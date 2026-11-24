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
$resourceViews = Get-Content -Raw -Encoding UTF8 (Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/ResourceViews.java')
$onStart = Get-JavaMethodBody $mainActivity 'protected void onStart()'
$onStop = Get-JavaMethodBody $mainActivity 'protected void onStop()'
$showScreen = Get-JavaMethodBody $mainActivity 'private void showScreen()'
$detailSuspend = Get-JavaMethodBody $resourceViews 'void suspendPlayback()'
$detailResume = Get-JavaMethodBody $resourceViews 'void resumePlaybackIfNeeded(LanClient.Session session)'
$detailRelease = Get-JavaMethodBody $resourceViews 'void releasePlayback()'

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

$buildId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$classes = Join-Path $WorkDirectory $buildId
$null = New-Item -ItemType Directory -Force -Path $classes
$resumeStateSource = Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/PlaybackResumeState.java'
$resumeStateTest = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile/PlaybackResumeStateRegression.java'
& $javac -encoding UTF-8 -d $classes $resumeStateSource $resumeStateTest
if ($LASTEXITCODE -ne 0) { throw "javac exited with code $LASTEXITCODE" }
& $java -classpath $classes 'io.github.sukeyase.myhub.mobile.PlaybackResumeStateRegression'
if ($LASTEXITCODE -ne 0) { throw "Playback state regression runner exited with code $LASTEXITCODE" }
Write-Output 'Playback lifecycle wiring regressions passed: Activity, Detail, and exact-resource delegates; background and manual-pause state.'
