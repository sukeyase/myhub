param(
    [Parameter(Mandatory = $true)] [string] $JavaHome,
    [Parameter(Mandatory = $true)] [string] $WorkDirectory
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$package = Join-Path $root 'src/main/java/io/github/sukeyase/myhub/mobile'
$classes = Join-Path $WorkDirectory ([Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Force -Path $classes
$sources = @(
    (Join-Path $PSScriptRoot 'android/media/MediaDataSource.java'),
    (Join-Path $PSScriptRoot 'support/org/json/JSONException.java'),
    (Join-Path $PSScriptRoot 'support/org/json/JSONObject.java'),
    (Join-Path $PSScriptRoot 'support/org/json/JSONArray.java'),
    (Join-Path $package 'LanEndpoint.java'),
    (Join-Path $package 'LanClient.java'),
    (Join-Path $package 'VideoGestureState.java'),
    (Join-Path $package 'VideoQueue.java'),
    (Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile/VideoGestureQueueRegression.java')
)
& (Join-Path $JavaHome 'bin/javac.exe') --release 8 -encoding UTF-8 -d $classes $sources
if ($LASTEXITCODE -ne 0) { throw "javac exited with code $LASTEXITCODE" }
& (Join-Path $JavaHome 'bin/java.exe') -classpath $classes 'io.github.sukeyase.myhub.mobile.VideoGestureQueueRegression'
if ($LASTEXITCODE -ne 0) { throw "Video regression exited with code $LASTEXITCODE" }

$player = Get-Content -Raw -Encoding UTF8 (Join-Path $package 'MediaPlaybackView.java')
$activity = Get-Content -Raw -Encoding UTF8 (Join-Path $package 'VideoPlayerActivity.java')
$completionStart = $player.IndexOf('next.setOnCompletionListener(')
$completionEnd = $player.IndexOf('next.setOnErrorListener(', $completionStart)
$completion = $player.Substring($completionStart, $completionEnd - $completionStart)
if ($completion -notmatch '(?s)finished = true;.*rememberCheckpoint\(true\);.*advanceOnCompletion\(\);') {
    throw 'Auto-advance must follow the finished checkpoint.'
}
if ($player -notmatch 'if \(autoAdvance\.isChecked\(\) && advance != null\) advance\.run\(\);' -or
        $activity -notmatch 'next \? \(\) -> navigateQueue\(1\) : null' -or
        $activity -notmatch 'savedInstanceState != null && savedInstanceState\.getBoolean\(AUTO_ADVANCE\)') {
    throw 'Auto-advance must be opt-in, default off and use the guarded next action.'
}
Write-Output 'Video auto-advance wiring regression passed.'
