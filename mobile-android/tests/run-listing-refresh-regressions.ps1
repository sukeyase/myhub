param(
    [Parameter(Mandatory = $true)] [string] $JavaHome,
    [Parameter(Mandatory = $true)] [string] $WorkDirectory
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$packagePath = 'io/github/sukeyase/myhub/mobile'
$classes = Join-Path $WorkDirectory ('listing-refresh-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $classes

& (Join-Path $JavaHome 'bin/javac.exe') --release 8 -encoding UTF-8 -d $classes `
    (Join-Path $root "src/main/java/$packagePath/ListingRefreshState.java") `
    (Join-Path $root "src/main/java/$packagePath/DetailRefreshPolicy.java") `
    (Join-Path $PSScriptRoot "$packagePath/ListingRefreshRegression.java")
if ($LASTEXITCODE -ne 0) { throw 'Listing refresh regression compilation failed.' }

& (Join-Path $JavaHome 'bin/java.exe') -cp $classes io.github.sukeyase.myhub.mobile.ListingRefreshRegression (Join-Path $root "src/main/java/$packagePath")
if ($LASTEXITCODE -ne 0) { throw 'Listing refresh regression failed.' }
