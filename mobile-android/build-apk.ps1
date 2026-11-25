param(
    [Parameter(Mandatory = $true)]
    [string] $OutputDirectory,
    [string] $AndroidSdk = $env:ANDROID_HOME,
    [string] $JavaHome = $env:JAVA_HOME
)

$ErrorActionPreference = 'Stop'

function Invoke-NativeBuildTool {
    param([string] $Program, [string[]] $ToolArguments)
    & $Program @ToolArguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Program exited with code $LASTEXITCODE"
    }
}

if (-not $AndroidSdk) { $AndroidSdk = $env:ANDROID_SDK_ROOT }
if (-not $AndroidSdk) { $AndroidSdk = Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
if (-not $JavaHome) { throw 'Pass the JDK 17 directory as -JavaHome or set JAVA_HOME.' }

$buildTools = Join-Path $AndroidSdk 'build-tools/34.0.0'
$platformJar = Join-Path $AndroidSdk 'platforms/android-34/android.jar'
$aapt2 = Join-Path $buildTools 'aapt2.exe'
$d8 = Join-Path $buildTools 'd8.bat'
$zipalign = Join-Path $buildTools 'zipalign.exe'
$apksigner = Join-Path $buildTools 'apksigner.bat'
$javac = Join-Path $JavaHome 'bin/javac.exe'
$jar = Join-Path $JavaHome 'bin/jar.exe'
$keytool = Join-Path $JavaHome 'bin/keytool.exe'
foreach ($requiredFile in @($platformJar, $aapt2, $d8, $zipalign, $apksigner, $javac, $jar, $keytool)) {
    if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
        throw "Missing required SDK or JDK file: $requiredFile"
    }
}

$outputRoot = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
$buildId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$buildDirectory = Join-Path $outputRoot $buildId
$classesDirectory = Join-Path $buildDirectory 'classes'
$dexDirectory = Join-Path $buildDirectory 'dex'
$javaDirectory = Join-Path $buildDirectory 'generated'
$null = New-Item -ItemType Directory -Force -Path $classesDirectory, $dexDirectory, $javaDirectory

$sourceDirectory = Join-Path $PSScriptRoot 'src/main'
$compiledResources = Join-Path $buildDirectory 'resources.zip'
$brandDirectory = Join-Path $buildDirectory 'brand-res'
$brandDrawable = Join-Path $brandDirectory 'drawable-nodpi'
$compiledBrand = Join-Path $buildDirectory 'brand.zip'
$desktopRoot = Join-Path (Split-Path -Parent $PSScriptRoot) 'green-resources-manager'
$desktopLogo = Join-Path $desktopRoot 'public/app-icon.png'
$unsignedApk = Join-Path $buildDirectory 'unsigned.apk'
$alignedApk = Join-Path $buildDirectory 'aligned.apk'
$apkPath = Join-Path $buildDirectory 'myhub-mobile-0.1.0.apk'
$keystore = Join-Path $outputRoot 'myhub-mobile-debug.jks'
$previousJavaHome = $env:JAVA_HOME
$env:JAVA_HOME = $JavaHome

try {
    $null = New-Item -ItemType Directory -Path $brandDrawable
    Copy-Item -LiteralPath $desktopLogo -Destination (Join-Path $brandDrawable 'myhub_icon.png')
    foreach ($theme in @('a', 'b', 'd')) {
        $themeDirectory = Join-Path $desktopRoot "public/themes/$theme"
        $themeInfo = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $themeDirectory 'manifest.json') | ConvertFrom-Json
        foreach ($variant in @(@{Name='day'; Path=$themeInfo.activeBackgrounds.light},
                @{Name='night'; Path=$themeInfo.activeBackgrounds.dark})) {
            if ($variant.Path -notmatch '^raster/[a-zA-Z0-9_-]+\.png$') {
                throw "Missing or invalid Android theme artwork in theme $theme."
            }
            $drawable = "myhub_theme_${theme}_$($variant.Name).png"
            Copy-Item -LiteralPath (Join-Path $themeDirectory $variant.Path) -Destination (Join-Path $brandDrawable $drawable)
        }
    }
    $iconRegistry = Join-Path $desktopRoot 'src/assets/icons/icon-data.json'
    & (Join-Path $PSScriptRoot 'write-desktop-icon-resources.ps1') -RegistryPath $iconRegistry -OutputDirectory (Join-Path $brandDirectory 'drawable')
    Invoke-NativeBuildTool $aapt2 @(
        'compile', '--dir', (Join-Path $sourceDirectory 'res'), '-o', $compiledResources
    )
    Invoke-NativeBuildTool $aapt2 @('compile', '--no-crunch', '--dir', $brandDirectory, '-o', $compiledBrand)
    Invoke-NativeBuildTool $aapt2 @(
        'link', '-I', $platformJar, '--manifest', (Join-Path $sourceDirectory 'AndroidManifest.xml'),
        '--java', $javaDirectory, '--min-sdk-version', '26', '--target-sdk-version', '34',
        '--version-code', '16', '--version-name', '0.1.0', '-o', $unsignedApk, $compiledResources, $compiledBrand
    )

    $sourcePaths = @((Join-Path $sourceDirectory 'java'), $javaDirectory)
    $sourceFiles = @(Get-ChildItem -LiteralPath $sourcePaths -File -Filter '*.java' -Recurse |
        ForEach-Object FullName)
    Invoke-NativeBuildTool $javac (@(
        '--release', '8', '-encoding', 'UTF-8', '-classpath', $platformJar, '-d', $classesDirectory
    ) + $sourceFiles)

    $classArchive = Join-Path $buildDirectory 'classes.jar'
    Invoke-NativeBuildTool $jar @('--create', '--file', $classArchive, '-C', $classesDirectory, '.')
    Invoke-NativeBuildTool $d8 @(
        '--lib', $platformJar, '--min-api', '26', '--output', $dexDirectory, $classArchive
    )

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    Add-Type -AssemblyName System.IO.Compression
    $archive = [IO.Compression.ZipFile]::Open($unsignedApk, [IO.Compression.ZipArchiveMode]::Update)
    try {
        foreach ($dexFile in (Get-ChildItem -LiteralPath $dexDirectory -File -Filter 'classes*.dex')) {
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, $dexFile.FullName, $dexFile.Name, [IO.Compression.CompressionLevel]::NoCompression
            )
        }
    } finally {
        $archive.Dispose()
    }

    Invoke-NativeBuildTool $zipalign @('-f', '-p', '4', $unsignedApk, $alignedApk)
    if (-not (Test-Path -LiteralPath $keystore -PathType Leaf)) {
        Invoke-NativeBuildTool $keytool @(
            '-genkeypair', '-keystore', $keystore, '-storetype', 'JKS',
            '-storepass', 'android', '-keypass', 'android', '-alias', 'androiddebugkey',
            '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
            '-dname', 'CN=Android Debug,O=myhub,C=US'
        )
    }
    Invoke-NativeBuildTool $apksigner @(
        'sign', '--ks', $keystore, '--ks-key-alias', 'androiddebugkey',
        '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--out', $apkPath, $alignedApk
    )
    Invoke-NativeBuildTool $apksigner @('verify', '--verbose', $apkPath)
    Invoke-NativeBuildTool $zipalign @('-c', '4', $apkPath)
    Write-Output $apkPath
} finally {
    $env:JAVA_HOME = $previousJavaHome
}
