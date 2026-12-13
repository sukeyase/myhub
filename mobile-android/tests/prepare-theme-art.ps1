param(
    [Parameter(Mandatory = $true)] [string] $DesktopProjectRoot,
    [Parameter(Mandatory = $true)] [string] $FixtureDirectory
)

$ErrorActionPreference = 'Stop'
$null = New-Item -ItemType Directory -Path $FixtureDirectory
foreach ($theme in @('a', 'b', 'd')) {
    $themeDirectory = Join-Path $DesktopProjectRoot "public/themes/$theme"
    $manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $themeDirectory 'manifest.json') | ConvertFrom-Json
    foreach ($mode in @('light', 'dark')) {
        $relativePath = $manifest.activeBackgrounds.$mode
        if ($relativePath -cnotmatch '\Araster/[a-zA-Z0-9_-]+\.(png|webp)\z') {
            throw "Missing or invalid $mode artwork in theme $theme."
        }
        $source = Join-Path $themeDirectory $relativePath
        if (!(Test-Path -LiteralPath $source -PathType Leaf)) {
            throw "Missing theme artwork file: $source"
        }
        $destination = Join-Path $FixtureDirectory "$theme-$mode.png"
        if ($relativePath.EndsWith('.png', [StringComparison]::Ordinal)) {
            Copy-Item -LiteralPath $source -Destination $destination
        } else {
            $ffmpeg = (Get-Command ffmpeg -CommandType Application).Source
            & $ffmpeg -nostdin -hide_banner -loglevel error -n -protocol_whitelist file `
                -i $source -map 0:v:0 -frames:v 1 -c:v png -threads 1 -update 1 $destination
            if ($LASTEXITCODE -ne 0) { throw "ffmpeg could not decode $source (exit $LASTEXITCODE)" }
        }
        Write-Output ("Artwork fixture {0}/{1}: {2}" -f $theme, $mode, $relativePath)
    }
}
