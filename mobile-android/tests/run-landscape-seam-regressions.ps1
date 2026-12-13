param(
    [Parameter(Mandatory = $true)] [string] $JavaHome,
    [Parameter(Mandatory = $true)] [string] $WorkDirectory,
    [Parameter(Mandatory = $true)] [string] $DesktopProjectRoot
)

$ErrorActionPreference = 'Stop'
$javac = Join-Path $JavaHome 'bin/javac.exe'
$java = Join-Path $JavaHome 'bin/java.exe'
foreach ($requiredFile in @($javac, $java)) {
    if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
        throw "Missing landscape regression dependency: $requiredFile"
    }
}

$source = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile/LandscapeSeamRegression.java'
$buildId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$classes = Join-Path $WorkDirectory $buildId
$null = New-Item -ItemType Directory -Force -Path $classes
$artwork = Join-Path $classes 'artwork'
& (Join-Path $PSScriptRoot 'prepare-theme-art.ps1') -DesktopProjectRoot $DesktopProjectRoot -FixtureDirectory $artwork
$crop = Join-Path (Split-Path -Parent $PSScriptRoot) 'src/main/java/io/github/sukeyase/myhub/mobile/RoleSceneCrop.java'
& $javac -encoding UTF-8 -d $classes $source $crop
if ($LASTEXITCODE -ne 0) { throw "javac exited with code $LASTEXITCODE" }
& $java -classpath $classes 'io.github.sukeyase.myhub.mobile.LandscapeSeamRegression' $artwork
if ($LASTEXITCODE -ne 0) { throw "Landscape seam regression runner exited with code $LASTEXITCODE" }
