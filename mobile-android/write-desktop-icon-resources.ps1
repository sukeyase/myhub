param(
    [Parameter(Mandatory = $true)]
    [string] $RegistryPath,
    [Parameter(Mandatory = $true)]
    [string] $OutputDirectory
)

$ErrorActionPreference = 'Stop'
$culture = [Globalization.CultureInfo]::InvariantCulture
$utf8 = [Text.UTF8Encoding]::new($false)
$registry = (Get-Content -LiteralPath $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json).icons

function Get-VectorPathData {
    param($Node)

    $a = $Node.attrs
    switch ($Node.tag) {
        'path' { return $a.d }
        'line' {
            return [string]::Format($culture, 'M{0} {1} L{2} {3}', @($a.x1, $a.y1, $a.x2, $a.y2))
        }
        'circle' {
            $radius = [double] $a.r
            return [string]::Format(
                $culture, 'M{0} {1} a{2} {2} 0 1 0 {3} 0 a{2} {2} 0 1 0 {4} 0 Z',
                @(([double] $a.cx - $radius), $a.cy, $radius, (2 * $radius), (-2 * $radius))
            )
        }
        'rect' {
            $x = [double] $a.x
            $y = [double] $a.y
            $width = [double] $a.width
            $height = [double] $a.height
            $radius = [double] $a.rx
            if ($radius -eq 0) {
                return [string]::Format($culture, 'M{0} {1} h{2} v{3} h{4} Z',
                    @($x, $y, $width, $height, (-$width)))
            }
            $horizontal = $width - 2 * $radius
            $vertical = $height - 2 * $radius
            return [string]::Format(
                $culture,
                'M{0} {1} h{2} a{3} {3} 0 0 1 {3} {3} v{4} a{3} {3} 0 0 1 {6} {3} h{5} a{3} {3} 0 0 1 {6} {6} v{7} a{3} {3} 0 0 1 {3} {6} Z',
                @(($x + $radius), $y, $horizontal, $radius, $vertical, (-$horizontal), (-$radius), (-$vertical))
            )
        }
        default { throw "Unsupported desktop icon node '$($Node.tag)'." }
    }
}

$keys = @(
    'resource-view', 'category-center', 'search', 'link', 'window',
    'software', 'game', 'manga', 'novel', 'single-image', 'video', 'audio',
    'website', 'other', 'folder-open', 'refresh', 'chevron-left',
    'favorites', 'star-filled', 'star-outline', 'play', 'pause',
    'home', 'settings', 'palette', 'chevron-right', 'chevron-down'
)
[IO.Directory]::CreateDirectory($OutputDirectory) | Out-Null
foreach ($key in $keys) {
    $icon = $registry.$key
    if (!$icon -or !$icon.nodes -or $icon.mode -notin @('stroke', 'fill')) {
        throw "Missing Android icon '$key' in the desktop registry."
    }
    $mirror = if ($key -eq 'chevron-left') { ' android:autoMirrored="true"' } else { '' }
    $lines = @(
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"'
        '    android:width="24dp" android:height="24dp"'
        ('    android:viewportWidth="24" android:viewportHeight="24"' + $mirror + '>')
    )
    foreach ($node in $icon.nodes) {
        $path = [Security.SecurityElement]::Escape((Get-VectorPathData $node))
        $a = $node.attrs
        $paint = if ($a.fill -eq 'currentColor' -or (!$a.fill -and $icon.mode -eq 'fill')) {
            ' android:fillColor="#FFFFFFFF"'
        } else {
            ''
        }
        if ($a.'fill-opacity') { $paint += ' android:fillAlpha="' + $a.'fill-opacity' + '"' }
        if ($a.stroke -eq 'currentColor' -or (!$a.stroke -and $icon.mode -eq 'stroke')) {
            $paint += ' android:strokeColor="#FFFFFFFF" android:strokeWidth="1.8" android:strokeLineCap="round" android:strokeLineJoin="round"'
        }
        $lines += ('    <path android:pathData="' + $path + '"' + $paint + ' />')
    }
    $lines += '</vector>'
    $filename = 'myhub_' + $key.Replace('-', '_') + '.xml'
    [IO.File]::WriteAllLines((Join-Path $OutputDirectory $filename), $lines, $utf8)
}
