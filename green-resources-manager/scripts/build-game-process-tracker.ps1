[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitOperatingSystem) {
    throw 'GAME_PROCESS_TRACKER_BUILD_REQUIRES_WINDOWS_X64'
}

$appRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$sourcePath = Join-Path $appRoot 'native/game-process-tracker/Program.cs'
$outputDirectory = Join-Path $appRoot 'build/game-process-tracker'
$outputPath = Join-Path $outputDirectory 'GrmGameProcessTracker.exe'
$compilerPath = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$referenceDirectory = Join-Path ${env:ProgramFiles(x86)} 'Reference Assemblies/Microsoft/Framework/.NETFramework/v4.8'

$appPrefix = $appRoot.TrimEnd([char[]]@('\', '/')) + [IO.Path]::DirectorySeparatorChar
$resolvedOutput = [IO.Path]::GetFullPath($outputPath)
if (-not $resolvedOutput.StartsWith($appPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'GAME_PROCESS_TRACKER_OUTPUT_OUTSIDE_APP'
}

if (-not (Test-Path -LiteralPath $compilerPath -PathType Leaf)) {
    throw 'GAME_PROCESS_TRACKER_FRAMEWORK_COMPILER_UNAVAILABLE'
}
if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
    throw 'GAME_PROCESS_TRACKER_SOURCE_UNAVAILABLE'
}

$referenceNames = @(
    'mscorlib.dll',
    'System.dll',
    'System.Core.dll',
    'System.Runtime.Serialization.dll',
    'System.Xml.dll'
)
$references = @()
foreach ($referenceName in $referenceNames) {
    $referencePath = Join-Path $referenceDirectory $referenceName
    if (-not (Test-Path -LiteralPath $referencePath -PathType Leaf)) {
        throw 'GAME_PROCESS_TRACKER_NET48_REFERENCE_UNAVAILABLE'
    }
    $references += $referencePath
}

if (Test-Path -LiteralPath $outputDirectory) {
    $directoryInfo = Get-Item -LiteralPath $outputDirectory -Force
    if (-not $directoryInfo.PSIsContainer -or ($directoryInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'GAME_PROCESS_TRACKER_OUTPUT_DIRECTORY_UNSAFE'
    }
} else {
    New-Item -ItemType Directory -Path $outputDirectory | Out-Null
}

$temporaryPath = Join-Path $outputDirectory ('.GrmGameProcessTracker.' + [Guid]::NewGuid().ToString('N') + '.tmp.exe')
try {
    $compilerArguments = @(
        '/noconfig',
        '/nostdlib+',
        '/nologo',
        '/target:exe',
        '/platform:x64',
        '/optimize+',
        ('/out:' + $temporaryPath)
    )
    foreach ($referencePath in $references) {
        $compilerArguments += '/reference:' + $referencePath
    }
    $compilerArguments += $sourcePath

    & $compilerPath @compilerArguments
    if ($LASTEXITCODE -ne 0) {
        throw ('GAME_PROCESS_TRACKER_COMPILE_FAILED_' + $LASTEXITCODE)
    }
    if (-not (Test-Path -LiteralPath $temporaryPath -PathType Leaf)) {
        throw 'GAME_PROCESS_TRACKER_OUTPUT_MISSING'
    }

    if (Test-Path -LiteralPath $outputPath -PathType Leaf) {
        [IO.File]::Replace($temporaryPath, $outputPath, [System.Management.Automation.Language.NullString]::Value)
    } else {
        [IO.File]::Move($temporaryPath, $outputPath)
    }
} finally {
    if (Test-Path -LiteralPath $temporaryPath -PathType Leaf) {
        Remove-Item -LiteralPath $temporaryPath -Force
    }
}
