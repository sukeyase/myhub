param(
    [Parameter(Mandatory = $true)] [string] $AndroidSdk,
    [Parameter(Mandatory = $true)] [string] $JavaHome,
    [Parameter(Mandatory = $true)] [string] $WorkDirectory
)

$ErrorActionPreference = 'Stop'
$androidJar = Join-Path $AndroidSdk 'platforms/android-34/android.jar'
$javac = Join-Path $JavaHome 'bin/javac.exe'
$java = Join-Path $JavaHome 'bin/java.exe'
foreach ($requiredFile in @($androidJar, $javac, $java)) {
    if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
        throw "Missing playback history regression dependency: $requiredFile"
    }
}

$sourceRoot = Split-Path -Parent $PSScriptRoot
$buildId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$classes = Join-Path $WorkDirectory $buildId
$null = New-Item -ItemType Directory -Force -Path $classes
$packageRoot = Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile'
$testRoot = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile'
$supportRoot = Join-Path $PSScriptRoot 'support'
$sources = @(
    (Join-Path $PSScriptRoot 'android/media/MediaDataSource.java'),
    (Join-Path $supportRoot 'org/json/JSONException.java'),
    (Join-Path $supportRoot 'org/json/JSONObject.java'),
    (Join-Path $supportRoot 'org/json/JSONArray.java'),
    (Join-Path $packageRoot 'LanEndpoint.java'),
    (Join-Path $packageRoot 'LanClient.java'),
    (Join-Path $packageRoot 'LocalPlaybackHistory.java'),
    (Join-Path $testRoot 'PlaybackHistoryRegression.java')
)
& $javac --release 8 -encoding UTF-8 -classpath $androidJar -d $classes $sources
if ($LASTEXITCODE -ne 0) { throw "javac exited with code $LASTEXITCODE" }
& $java -classpath ($classes + ';' + $androidJar) 'io.github.sukeyase.myhub.mobile.PlaybackHistoryRegression'
if ($LASTEXITCODE -ne 0) { throw "Playback history regression runner exited with code $LASTEXITCODE" }
Write-Output 'Playback history regressions passed: negotiation, stable identity, parsing and private persistence.'
