param(
    [Parameter(Mandatory = $true)] [string] $JavaHome,
    [Parameter(Mandatory = $true)] [string] $WorkDirectory
)

$ErrorActionPreference = 'Stop'
$javac = Join-Path $JavaHome 'bin/javac.exe'
$java = Join-Path $JavaHome 'bin/java.exe'
foreach ($requiredFile in @($javac, $java)) {
    if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
        throw "Missing collection reader regression dependency: $requiredFile"
    }
}

$sourceRoot = Split-Path -Parent $PSScriptRoot
$buildId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$classes = Join-Path $WorkDirectory $buildId
$null = New-Item -ItemType Directory -Force -Path $classes
$packageRoot = Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile'
$testRoot = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile'
$supportRoot = Join-Path $PSScriptRoot 'support'
$collectionViewPath = Join-Path $packageRoot 'CollectionBrowserView.java'
$collectionView = Get-Content -Raw -Encoding UTF8 $collectionViewPath
function Get-JavaMethodBody {
    param([string] $Source, [string] $Signature)
    $start = $Source.IndexOf($Signature, [StringComparison]::Ordinal)
    if ($start -lt 0) { throw "Missing expected collection UI method: $Signature" }
    $open = $Source.IndexOf('{', $start)
    if ($open -lt 0) { throw "Missing method body: $Signature" }
    $depth = 0
    for ($index = $open; $index -lt $Source.Length; $index++) {
        if ($Source[$index] -eq '{') { $depth++ }
        elseif ($Source[$index] -eq '}') {
            $depth--
            if ($depth -eq 0) { return $Source.Substring($open + 1, $index - $open - 1) }
        }
    }
    throw "Unclosed method body: $Signature"
}

$resourceCard = Get-JavaMethodBody $collectionView 'private View resourceCard(Entry item)'
$cardCreation = $resourceCard.IndexOf('ResourceViews.Card card = new ResourceViews.Card', [StringComparison]::Ordinal)
$coverRegistration = $resourceCard.IndexOf('covers.add(card.cover);', [StringComparison]::Ordinal)
$cardReturn = $resourceCard.IndexOf('return card;', [StringComparison]::Ordinal)
if ($cardCreation -lt 0 -or $coverRegistration -le $cardCreation -or $cardReturn -le $coverRegistration) {
    throw 'Ready collection resources must register their actual card cover before returning the card.'
}
if ($resourceCard.IndexOf('if (card.cover.coverId != null)', [StringComparison]::Ordinal) -lt 0) {
    throw 'Collection resource preview registration must skip missing cover handles.'
}
$renderPreviews = Get-JavaMethodBody $collectionView 'void renderPreviews(CoverLoader loader)'
if ($renderPreviews.IndexOf('ResourceViews.loadVisible(loader, covers, visibleBounds);', [StringComparison]::Ordinal) -lt 0) {
    throw 'Registered collection covers must flow through the existing visible-cover loader.'
}
$sources = @(
    (Join-Path $PSScriptRoot 'android/media/MediaDataSource.java'),
    (Join-Path $supportRoot 'org/json/JSONException.java'),
    (Join-Path $supportRoot 'org/json/JSONObject.java'),
    (Join-Path $supportRoot 'org/json/JSONArray.java'),
    (Join-Path $packageRoot 'LanEndpoint.java'),
    (Join-Path $packageRoot 'LanClient.java'),
    (Join-Path $packageRoot 'CollectionDisplayText.java'),
    (Join-Path $testRoot 'CollectionReaderRegression.java'),
    (Join-Path $testRoot 'RecentHandleRegression.java')
)
& $javac --release 8 -encoding UTF-8 -d $classes $sources
if ($LASTEXITCODE -ne 0) { throw "javac exited with code $LASTEXITCODE" }
& $java -classpath $classes 'io.github.sukeyase.myhub.mobile.CollectionReaderRegression'
if ($LASTEXITCODE -ne 0) { throw "Collection reader regressions exited with code $LASTEXITCODE" }
& $java -classpath $classes 'io.github.sukeyase.myhub.mobile.RecentHandleRegression'
if ($LASTEXITCODE -ne 0) { throw "Recent-handle regressions exited with code $LASTEXITCODE" }
Write-Output 'Collection preview wiring regression passed: ready resource covers are registered for visible loading.'
