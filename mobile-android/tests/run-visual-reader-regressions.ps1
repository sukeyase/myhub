param(
    [Parameter(Mandatory = $true)] [string] $JavaHome,
    [Parameter(Mandatory = $true)] [string] $AndroidSdk,
    [Parameter(Mandatory = $true)] [string] $WorkDirectory
)

$ErrorActionPreference = 'Stop'
$javac = Join-Path $JavaHome 'bin/javac.exe'
$java = Join-Path $JavaHome 'bin/java.exe'
$platform = Join-Path $AndroidSdk 'platforms/android-34/android.jar'
$aapt2 = Join-Path $AndroidSdk 'build-tools/34.0.0/aapt2.exe'
foreach ($dependency in @($javac, $java, $platform, $aapt2)) {
    if (-not (Test-Path -LiteralPath $dependency -PathType Leaf)) {
        throw "Missing reader test dependency: $dependency"
    }
}
$classes = Join-Path $WorkDirectory ([guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Force -Path $classes
$main = Join-Path (Split-Path -Parent $PSScriptRoot) 'src/main'
$package = Join-Path $main 'java/io/github/sukeyase/myhub/mobile'
$test = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile/VisualReaderRegression.java'
$project = Split-Path -Parent $PSScriptRoot
$desktop = Join-Path (Split-Path -Parent $project) 'green-resources-manager'
$brand = Join-Path $classes 'brand'
$drawable = Join-Path $brand 'drawable'
$null = New-Item -ItemType Directory -Force -Path $drawable
Copy-Item -LiteralPath (Join-Path $desktop 'public/app-icon.png') -Destination (Join-Path $drawable 'myhub_icon.png')
& (Join-Path $project 'write-desktop-icon-resources.ps1') `
    -RegistryPath (Join-Path $desktop 'src/assets/icons/icon-data.json') -OutputDirectory $drawable

$resources = Join-Path $classes 'resources.zip'
$icons = Join-Path $classes 'icons.zip'
$generated = Join-Path $classes 'generated'
& $aapt2 compile --dir (Join-Path $main 'res') -o $resources
if ($LASTEXITCODE -ne 0) { throw "Reader resource compilation failed: $LASTEXITCODE" }
& $aapt2 compile --no-crunch --dir $brand -o $icons
if ($LASTEXITCODE -ne 0) { throw "Reader icon compilation failed: $LASTEXITCODE" }
& $aapt2 link -I $platform --manifest (Join-Path $main 'AndroidManifest.xml') `
    --java $generated --min-sdk-version 26 --target-sdk-version 34 `
    -o (Join-Path $classes 'resources.apk') $resources $icons
if ($LASTEXITCODE -ne 0) { throw "Reader resource link failed: $LASTEXITCODE" }

$sources = @('ReaderGeometry.java', 'ReaderActivity.java', 'ReaderSession.java',
    'NovelReaderActivity.java', 'ImageGalleryActivity.java', 'MobilePalette.java', 'MobileUi.java', 'RoleThemeDecoration.java', 'IconView.java') | ForEach-Object { Join-Path $package $_ }
$r = Join-Path $generated 'io/github/sukeyase/myhub/mobile/R.java'
& $javac --release 8 -encoding UTF-8 -classpath $platform -d $classes $sources $r $test
if ($LASTEXITCODE -ne 0) { throw "Reader javac failed: $LASTEXITCODE" }
& $java -classpath $classes io.github.sukeyase.myhub.mobile.VisualReaderRegression $package
if ($LASTEXITCODE -ne 0) { throw "Visual reader regressions failed: $LASTEXITCODE" }

[xml] $manifest = Get-Content -LiteralPath (Join-Path $main 'AndroidManifest.xml') -Raw
$android = 'http://schemas.android.com/apk/res/android'
foreach ($name in @('.ImageGalleryActivity', '.NovelReaderActivity')) {
    $activity = @($manifest.manifest.application.activity | Where-Object {
        $_.GetAttribute('name', $android) -eq $name
    })
    if ($activity.Count -ne 1 -or $activity[0].GetAttribute('exported', $android) -ne 'false') {
        throw "Missing non-exported reader activity: $name"
    }
    $changes = $activity[0].GetAttribute('configChanges', $android) -split '\|'
    foreach ($change in @('fontScale', 'orientation', 'screenSize')) {
        if ($changes -notcontains $change) { throw "Reader activity must handle ${change}: $name" }
    }
}
Write-Output 'Both reader activities are non-exported and handle font scale and orientation changes.'
