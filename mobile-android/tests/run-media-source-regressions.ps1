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
        throw "Missing regression runner dependency: $requiredFile"
    }
}

$sourceRoot = Split-Path -Parent $PSScriptRoot
$buildId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$classes = Join-Path $WorkDirectory $buildId
$null = New-Item -ItemType Directory -Force -Path $classes
$clientSource = Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/LanClient.java'
$endpointSource = Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/LanEndpoint.java'
$resumeStateSource = Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile/PlaybackResumeState.java'
$frameworkStub = Join-Path $PSScriptRoot 'android/media/MediaDataSource.java'
$testSource = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile/MediaSourceRegression.java'
$resumeStateTest = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile/PlaybackResumeStateRegression.java'
$recentHandleTest = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile/RecentHandleRegression.java'

& $javac -encoding UTF-8 -classpath $androidJar -d $classes `
    $frameworkStub $endpointSource $clientSource $resumeStateSource $testSource $resumeStateTest $recentHandleTest
if ($LASTEXITCODE -ne 0) { throw "javac exited with code $LASTEXITCODE" }

& $java -classpath ($classes + ';' + $androidJar) 'io.github.sukeyase.myhub.mobile.MediaSourceRegression'
if ($LASTEXITCODE -ne 0) { throw "MediaSource regression runner exited with code $LASTEXITCODE" }
& $java -classpath ($classes + ';' + $androidJar) 'io.github.sukeyase.myhub.mobile.PlaybackResumeStateRegression'
if ($LASTEXITCODE -ne 0) { throw "Playback resume regression runner exited with code $LASTEXITCODE" }
& $java -classpath ($classes + ';' + $androidJar) 'io.github.sukeyase.myhub.mobile.RecentHandleRegression'
if ($LASTEXITCODE -ne 0) { throw "Recent handle regression runner exited with code $LASTEXITCODE" }
