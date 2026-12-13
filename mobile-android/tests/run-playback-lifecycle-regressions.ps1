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
$audio = Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/MobileAudioController.java')
$service = Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/MobileAudioService.java')
$manifest = Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/AndroidManifest.xml')
$audioPlay = Get-JavaMethodBody $audio 'void play()'
$audioPause = Get-JavaMethodBody $audio 'void pause()'
$audioSeek = Get-JavaMethodBody $audio 'void seek(long requested)'
$audioClose = Get-JavaMethodBody $audio 'private void retireTrack()'
$audioPrepare = Get-JavaMethodBody $audio 'private void prepare(Track current)'
$audioRead = Get-JavaMethodBody $audio 'private void readResume('
$detailConstructor = Get-JavaMethodBody $resourceViews 'Detail(MobileUi ui,'
$detailRender = Get-JavaMethodBody $resourceViews 'void render(MobileModel model)'
$detailAction = Get-JavaMethodBody $resourceViews 'private Button action(String label, Icon icon, Runnable onClick)'
$modelPlayAudio = Get-JavaMethodBody $mobileModel 'void playAudio(BottomNavigation.Tab tab)'
$miniBar = Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/MiniAudioBarView.java')
$miniRender = Get-JavaMethodBody $miniBar 'void render()'
$updateDetailMedia = Get-JavaMethodBody $resourceViews 'private void updatePlayback('
$disconnect = Get-JavaMethodBody $mobileModel 'void disconnect()'
$clearLibrary = Get-JavaMethodBody $mobileModel 'private void clearLibrary()'
$finish = Get-JavaMethodBody $mainActivity 'public void finish()'
$openReader = Get-JavaMethodBody $mainActivity 'private void openCurrentReader()'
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

Assert-ContainsInOrder $onStart 'MODEL.attach(onStateChanged);' 'MODEL.audio.attach(onAudioChanged);' 'Activity attaches only the audio observer'
if ([regex]::Matches($onStop, '\.audio\.close\(').Count -ne 1 -or
        $onStop -notmatch 'if\s*\(isFinishing\(\)\s*&&\s*MODEL\.audio\s*!=\s*null\) MODEL\.audio\.close\(\)') {
    throw 'Audio must survive normal Activity stops and close when finishing.'
}
if ($finish -notmatch 'MODEL\.audio\.close\(\)' -or
        ($showScreen + $openReader) -match 'audio\.close\(|audio\.pause\(|releasePlayback\(') {
    throw 'Explicit finish closes audio while navigation and reader launch preserve it.'
}
Assert-ContainsInOrder $detailConstructor 'playAudio = action("播放音频", Icon.PLAY, onPlayAudio);' 'actions.addView(playAudio,' 'detail attaches the delegated play action'
if ($detailAction -notmatch 'view -> onClick\.run\(\)' -or
        $showScreen -notmatch '\(\) -> MODEL\.playAudio\(activeTab\)' -or
        $modelPlayAudio -notmatch 'audio\.open\(session, detailResource, detail, context\)' -or
        ($detailConstructor + $detailRender + $updateDetailMedia) -match 'new MediaPlaybackView') {
    throw 'Audio detail must delegate playback to the app-owned controller.'
}
Assert-ContainsInOrder $detailConstructor 'actions.addView(playAudio,' 'playAudio.setVisibility(GONE);' 'audio action starts hidden'
if ($updateDetailMedia -notmatch 'boolean available = session != null && !resource\.resourceId\.isEmpty\(\);' -or
        $updateDetailMedia -notmatch 'playAudio\.setVisibility\(available && "audio"\.equals\(detail\.mediaKind\) \? VISIBLE : GONE\);' -or
        $detailRender -notmatch 'playAudio\.setVisibility\(GONE\);') {
    throw 'Audio detail action is available only for an accessible audio resource.'
}
Assert-ContainsInOrder $miniRender 'String status = audio.status();' 'title.setText(barTitle);' 'mini player sends audio status to its title'
if ($miniBar -notmatch 'title\.setSingleLine\(\);' -or
        $miniRender -notmatch 'progressPopup != null && !status\.isEmpty\(\) \? status \+ ".*?" \+ trackTitle : trackTitle;') {
    throw 'Compact mini player must show playback status before the title on its single visible line.'
}
Assert-ContainsInOrder $audioRead 'readSync(current, false)' 'prepare(current);' 'audio reads shared resume before preparation'
Assert-ContainsInOrder $audioPlay 'current.player.start();' 'current.started = true;' 'audio start gives history write authority'
Assert-ContainsInOrder $audioPlay 'current.player.start();' 'beginSync(current);' 'audio begins lease after native start'
Assert-ContainsInOrder $audioPause 'current.player.pause();' 'save(current, true);' 'explicit audio pause persists progress'
$audioBegin = Get-JavaMethodBody $audio 'private void beginSync('
$audioDrain = Get-JavaMethodBody $audio 'private void drain('
$audioSyncClosed = Get-JavaMethodBody $audio 'void syncClosed('
$audioReadSync = Get-JavaMethodBody $audio 'private boolean readSync('
$audioFreshLease = Get-JavaMethodBody $audio 'private void readFreshLease('
$audioListener = Get-JavaMethodBody $audio 'PlaybackSyncController.Listener listener('
Assert-ContainsInOrder $audioPause 'current.pauseDrain = current.sync;' 'drain(current, current.pauseDrain);' 'pause detaches and retires an in-flight begin'
Assert-ContainsInOrder $audioPause 'capture(current);' 'drain(current, current.pauseDrain);' 'pending audio begin receives the paused sample'
if ($audioPause -notmatch 'if \(current\.beginPending\)' -or $audioPause -notmatch 'else\s*\{\s*save\(current, true\);') {
    throw 'Only a begin-in-flight pause retires the lease.'
}
Assert-ContainsInOrder $audioDrain 'finalizing.add(sync);' 'sync.closeAfterFinal(' 'disconnect observes the paused final while begin is pending'
Assert-ContainsInOrder $audioSyncClosed 'current.pauseDrain = null;' 'readFreshLease(current);' 'rapid resume waits for pending lease finalization'
if ($audioPlay -notmatch 'current\.needsLease && current\.pauseDrain == null' -or
        $audioSyncClosed -notmatch 'current\.playing && current\.needsLease' -or
        $audioBegin -notmatch '!current\.playing' -or $audioBegin -notmatch 'current\.beginPending = current\.sync\.begin\(') {
    throw 'A fresh begin requires active native playback and a drained earlier lease.'
}
Assert-ContainsInOrder $audioReadSync 'current.mode != model.playbackModeRevision()' 'model.createPlaybackSyncController(' 'fresh lease stays in the original playback mode'
if ($audioFreshLease -notmatch 'readSync\(current, true\)' -or
        $audioListener -notmatch 'track == Track\.this && sync == expected' -or
        $audioListener -notmatch 'if \(keepPosition\) \{\s*beginSync\(Track\.this\);\s*\} else \{\s*if \(progress') {
    throw 'A fresh scoped read must preserve live progress and ignore retired callbacks.'
}
if ($audioSeek -match 'started\s*=' -or $audio -notmatch 'if \(!current\.started \|\|') {
    throw 'Seeking before successful playback cannot authorize history writes.'
}
Assert-ContainsInOrder $audioPrepare 'current.restoring = true;' 'ready.seekTo(current.position, MediaPlayer.SEEK_CLOSEST);' 'audio applies saved position before ready playback'
Assert-ContainsInOrder $audioClose 'capture(current);' 'drain(current, current.sync);' 'audio final captured before lease close'
Assert-ContainsInOrder $audioClose 'drain(current, current.sync);' 'current.player.release();' 'audio queues final before releasing player'
Assert-ContainsInOrder $audioClose 'current.source.close();' 'current.player.release();' 'LAN range cancellation precedes native player teardown'
Assert-ContainsInOrder $audioPrepare 'player.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK);' 'player.prepareAsync();' 'MediaPlayer manages its screen-off wake lock'
if ($manifest -notmatch 'android.permission.WAKE_LOCK') {
    throw 'Locked-screen audio must declare the permission for the player wake lock.'
}
Assert-ContainsInOrder $disconnect 'audio.close();' 'LanClient.unpair(oldSession);' 'disconnect starts finalization before remote revoke'
if ($disconnect -notmatch 'audio\.afterFinal\(revoke\)' -or $disconnect -notmatch '\|\| disconnecting') {
    throw 'Disconnect must wait for audio finalization and reject duplicate taps.'
}
Assert-ContainsInOrder $clearLibrary 'audio.close();' 'session = null;' 'expired session captures local audio history before invalidation'
if ($clearLibrary -notmatch '!audio\.isFinalizing\(controller\)' -or
        $audio -notmatch 'main\.postDelayed\(finalDeadline, 16000\)') {
    throw 'Session clear must preserve already closing audio leases and wait only for a bounded interval.'
}
if ($service -notmatch 'startForeground\(NOTIFICATION, notification\)' -or
        $service -notmatch 'setMediaSession\(session\.getSessionToken\(\)\)' -or
        $service -notmatch 'onTaskRemoved[\s\S]*?audio\.close\(\)' -or
        $manifest -notmatch 'android:foregroundServiceType="mediaPlayback"') {
    throw 'The media session must be published by a playback foreground service that closes when the task is removed.'
}
$openAudio = Get-JavaMethodBody $audio 'void open('
$requestAudioStart = Get-JavaMethodBody $service 'static void requestStart('
$requestAudioStop = Get-JavaMethodBody $service 'static void requestStop('
$onAudioCommand = Get-JavaMethodBody $service 'public int onStartCommand('
$onAudioDestroy = Get-JavaMethodBody $service 'public void onDestroy()'
$currentServiceAudio = Get-JavaMethodBody $service 'private MobileAudioController currentAudio()'
Assert-ContainsInOrder $openAudio 'if (track == null) return;' 'MobileAudioService.requestStart(context, this);' 'failed setup does not start foreground service'
Assert-ContainsInOrder $requestAudioStart 'if (startPending) return;' 'context.startForegroundService' 'reopen reuses a pending Android start'
if ($requestAudioStart -notmatch 'catch \(RuntimeException failure\)[\s\S]*?startPending = false;[\s\S]*?requested = null;') {
    throw 'Android foreground-start rejection must clear the pending request and controller.'
}
if ($requestAudioStop -notmatch 'if \(!startPending && running != null\) running\.stopPlaybackService\(\)' -or
        $requestAudioStop -match 'stopService\(') {
    throw 'Close cannot stop a service with an unacknowledged Android foreground start.'
}
Assert-ContainsInOrder $onAudioCommand 'startForeground(NOTIFICATION, acknowledgment);' 'stopPlaybackService();' 'a track closed during startup still acknowledges Android before stopping'
if ($onAudioDestroy -notmatch 'unexpected = currentAudio\(\)' -or
        $currentServiceAudio -notmatch 'running == this && !stopping && !startPending') {
    throw 'An obsolete service must not close the replacement controller during restart.'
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
Write-Output 'Playback lifecycle wiring regressions passed: read/start ordering, deferred finals, pre-start suspend/read reset, live-lease suspend, start-only write authority, manual Home refresh, app-owned audio navigation and finalization, and the media-session service.'
