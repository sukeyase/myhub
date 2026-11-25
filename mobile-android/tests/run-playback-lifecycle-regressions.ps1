param(
    [Parameter(Mandatory = $true)] [string] $JavaHome,
    [Parameter(Mandatory = $true)] [string] $WorkDirectory
)

$ErrorActionPreference = 'Stop'
$sourceRoot = Split-Path -Parent $PSScriptRoot
$javac = Join-Path $JavaHome 'bin/javac.exe'
$java = Join-Path $JavaHome 'bin/java.exe'
foreach ($requiredFile in @($javac, $java)) {
    if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
        throw "Missing playback regression dependency: $requiredFile"
    }
}

function Get-JavaMethodBody {
    param([string] $Source, [string] $Signature)
    $start = $Source.IndexOf($Signature, [StringComparison]::Ordinal)
    if ($start -lt 0) { throw "Missing expected Java method: $Signature" }
    $open = $Source.IndexOf('{', $start)
    if ($open -lt 0) { throw "Missing method body: $Signature" }
    $depth = 0
    for ($index = $open; $index -lt $Source.Length; $index++) {
        if ($Source[$index] -eq '{') { $depth++ }
        elseif ($Source[$index] -eq '}') {
            $depth--
            if ($depth -eq 0) { return $Source.Substring($open + 1, $index - $open - 1) }
        }
    }
    throw "Unclosed method body: $Signature"
}

function Assert-ContainsInOrder {
    param([string] $Body, [string] $First, [string] $Second, [string] $Label)
    $firstIndex = $Body.IndexOf($First, [StringComparison]::Ordinal)
    $secondIndex = $Body.IndexOf($Second, [StringComparison]::Ordinal)
    if ($firstIndex -lt 0 -or $secondIndex -le $firstIndex) {
        throw "Playback lifecycle wiring is missing or out of order: $Label"
    }
}

$mainActivity = Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/MainActivity.java')
$mobileModel = Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/MobileModel.java')
$resourceViews = Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/ResourceViews.java')
$mediaPlayback = Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/MediaPlaybackView.java')
$syncController = Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/PlaybackSyncController.java')
$onStart = Get-JavaMethodBody $mainActivity 'protected void onStart()'
$onStop = Get-JavaMethodBody $mainActivity 'protected void onStop()'
$showScreen = Get-JavaMethodBody $mainActivity 'private void showScreen()'
$detailSuspend = Get-JavaMethodBody $resourceViews 'void suspendPlayback()'
$detailResume = Get-JavaMethodBody $resourceViews 'void resumePlaybackIfNeeded(LanClient.Session session)'
$detailRelease = Get-JavaMethodBody $resourceViews 'void releasePlayback()'
$play = Get-JavaMethodBody $mediaPlayback 'void play()'
$awaitSyncRead = Get-JavaMethodBody $mediaPlayback 'private boolean awaitSyncRead()'
$retainedSeek = Get-JavaMethodBody $mediaPlayback 'private void seekRetainedPlayerToCandidate()'
$start = Get-JavaMethodBody $mediaPlayback 'private void start()'
$acquireLease = Get-JavaMethodBody $mediaPlayback 'private void acquireSyncLeaseAfterStart()'
$pause = Get-JavaMethodBody $mediaPlayback 'private void pause()'
$closeSync = Get-JavaMethodBody $mediaPlayback 'private void closeSyncControllerAfterStop()'
$prepareTimeout = Get-JavaMethodBody $mediaPlayback 'private void onPrepareTimeout()'
$suspend = Get-JavaMethodBody $mediaPlayback 'void suspend()'
$preStartSuspend = Get-JavaMethodBody $mediaPlayback 'private void cancelPreStartSyncForSuspend()'
$release = Get-JavaMethodBody $mediaPlayback 'void release()'
$seek = Get-JavaMethodBody $mediaPlayback 'private void seek(int position)'
$refreshHome = Get-JavaMethodBody $mobileModel 'void refreshHome()'
$refreshHomeData = Get-JavaMethodBody $mobileModel 'private void refreshHomeData()'
$closeAfterFinal = Get-JavaMethodBody $syncController 'void closeAfterFinal('
$beginResponse = Get-JavaMethodBody (Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/LanClient.java')) 'static PlaybackBegin readPlaybackBeginResponse('

Assert-ContainsInOrder $onStart 'MODEL.attach(onStateChanged);' 'detailView.resumePlaybackIfNeeded(MODEL.session);' 'Activity foreground resume'
if ($onStop -notmatch 'if\s*\(isFinishing\(\)\)\s*detailView\.releasePlayback\(\);\s*else\s*detailView\.suspendPlayback\(\);') {
    throw 'Activity stop must suspend on background and fully release while finishing.'
}
if ($showScreen -notmatch 'if\s*\(detailView\s*!=\s*null\)\s*detailView\.releasePlayback\(\);') {
    throw 'Replacing the detail screen must fully release its playback.'
}
if ($detailSuspend -notmatch 'playback\.suspend\(\);') {
    throw 'Detail must delegate background suspension to its playback view.'
}
if ($detailResume -notmatch 'playback\.resumeIfNeeded\(session,\s*resource\.resourceId\);') {
    throw 'Detail must restore only against its exact resource id and supplied session.'
}
if ($detailRelease -notmatch 'playback\.release\(\);') {
    throw 'Detail release must clear its playback state.'
}
Assert-ContainsInOrder $play 'if (awaitSyncRead()) return;' 'prepare(null);' 'sync read precedes media preparation'
Assert-ContainsInOrder $start 'player.start();' 'playbackTouched = true;' 'ownership waits for successful MediaPlayer.start'
Assert-ContainsInOrder $start 'player.start();' 'acquireSyncLeaseAfterStart();' 'lease acquisition follows actual playback start'
if ($beginResponse -match 'readPlaybackProgress|\.progress\s*=') {
    throw 'Begin response progress must not replace the non-owning read candidate.'
}
if ($closeSync -notmatch 'syncLeaseReady\s*\|\|\s*syncBeginPending') {
    throw 'A started player closing during begin must preserve its deferred final checkpoint.'
}
if ($pause -notmatch 'boolean\s+closePendingBegin\s*=\s*syncBeginPending;\s*if\s*\(closePendingBegin\)\s*closeSyncControllerAfterStop\(\);') {
    throw 'Pausing while begin is pending must queue the final checkpoint and close its lease.'
}
if ($closeAfterFinal -notmatch 'else\s+if\s*\(beginPending\)\s+deferredFinal\s*=\s*sample') {
    throw 'Closing during begin must defer the final checkpoint until the lease arrives.'
}
if ($prepareTimeout -notmatch 'if\s*\(syncReadPending\)') {
    throw 'A timed out non-owning read must be retired without acquiring a lease.'
}
if ($suspend -match 'closeSyncControllerAfterStop\(\)') {
    throw 'Temporary suspend must retain an already-started shared controller and lease.'
}
if ($suspend -notmatch 'syncWasStarted\s*=\s*syncModeAtStart\s*&&\s*\(syncLeaseReady\s*\|\|\s*syncBeginPending\)[\s\S]*?if\s*\(!syncWasStarted\)\s*cancelPreStartSyncForSuspend\(\)') {
    throw 'Suspend must retain a begun/in-flight lease, while invalidating pre-start reads.'
}
foreach ($stateFlag in @('syncReadPending', 'syncReadFinished', 'syncReadSucceeded', 'syncBeginPending', 'syncLeaseReady')) {
    if ($preStartSuspend -notmatch ([regex]::Escape($stateFlag) + '\s*=\s*false')) {
        throw "Pre-start suspend must reset $stateFlag before a fresh resume read."
    }
}
if ($preStartSuspend -notmatch 'syncController\s*=\s*null[\s\S]*?current\.cancelForModeChange\(\)') {
    throw 'Pre-start suspend must retire the old reader so resume can create a fresh controller.'
}
if ($preStartSuspend -notmatch 'syncUnavailable\s*=\s*syncRetired') {
    throw 'Pre-start suspend must preserve a server-retired writer state.'
}
if ($awaitSyncRead -notmatch 'syncRetired' -or $acquireLease -notmatch 'syncRetired') {
    throw 'A server-retired writer must not be read or reacquired on automatic resume.'
}
if (([regex]::Matches($mediaPlayback, 'syncRetired\s*=\s*true')).Count -ne 2) {
    throw 'Both read and write lease retirement callbacks must mark the view retired.'
}
if ($seek -match 'playbackTouched\s*=') {
    throw 'Seeking a prepared player must not authorize a checkpoint before successful start.'
}
if (([regex]::Matches($mediaPlayback, 'playbackTouched\s*=\s*true')).Count -ne 1) {
    throw 'Only the successful native start may authorize playback history writes.'
}
if ($awaitSyncRead -notmatch 'retainedPlayerReady\s*=\s*player\s*!=\s*null[\s\S]*?if\s*\(retainedPlayerReady\)\s*\{\s*seekRetainedPlayerToCandidate\(\)') {
    throw 'A fresh shared read in a retained prepared player must apply the candidate before starting.'
}
if ($retainedSeek -notmatch 'current\.seekTo\(target,\s*MediaPlayer\.SEEK_CLOSEST\)' -or $retainedSeek -notmatch 'preparing\s*=\s*true[\s\S]*?setOnSeekCompleteListener[\s\S]*?start\(\)') {
    throw 'A retained player must asynchronously seek the fresh candidate, including zero, before start.'
}
if ($release -notmatch 'closeSyncControllerAfterStop\(\)') {
    throw 'Actual release must close the active playback lease after its final checkpoint.'
}
Assert-ContainsInOrder $refreshHome 'refreshSharedPlaybackHistory();' 'refreshHomeData();' 'manual Home refresh reloads current-scope sync history'
if ($refreshHomeData -match 'refreshSharedPlaybackHistory\(\)') {
    throw 'Automatic pair/load Home fetches must not duplicate the shared-history refresh.'
}

$buildId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$classes = Join-Path $WorkDirectory $buildId
$null = New-Item -ItemType Directory -Force -Path $classes
$resumeStateSource = Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/PlaybackResumeState.java'
$resumeStateTest = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile/PlaybackResumeStateRegression.java'
& $javac -encoding UTF-8 -d $classes $resumeStateSource $resumeStateTest
if ($LASTEXITCODE -ne 0) { throw "javac exited with code $LASTEXITCODE" }
& $java -classpath $classes 'io.github.sukeyase.myhub.mobile.PlaybackResumeStateRegression'
if ($LASTEXITCODE -ne 0) { throw "Playback state regression runner exited with code $LASTEXITCODE" }
Write-Output 'Playback lifecycle wiring regressions passed: read/start ordering, deferred finals, pre-start suspend/read reset, live-lease suspend, start-only write authority, manual Home refresh, and Activity/Detail delegates.'
