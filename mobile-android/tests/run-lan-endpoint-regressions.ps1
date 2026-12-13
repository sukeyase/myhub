param(
    [Parameter(Mandatory = $true)] [string] $JavaHome,
    [Parameter(Mandatory = $true)] [string] $WorkDirectory
)

$ErrorActionPreference = 'Stop'
$javac = Join-Path $JavaHome 'bin/javac.exe'
$java = Join-Path $JavaHome 'bin/java.exe'
$node = (Get-Command node -ErrorAction Stop).Source
foreach ($requiredFile in @($javac, $java)) {
    if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
        throw "Missing endpoint regression dependency: $requiredFile"
    }
}

$buildId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$classes = Join-Path $WorkDirectory $buildId
$null = New-Item -ItemType Directory -Force -Path $classes
$certificate = Join-Path $classes 'lan-test-certificate.pem'
$fixtureWriter = Join-Path $PSScriptRoot 'write-lan-tls-fixture.cjs'
$fingerprint = & $node $fixtureWriter '192.168.1.20' $certificate
if ($LASTEXITCODE -ne 0) { throw "LAN certificate fixture generation exited with code $LASTEXITCODE" }
$fingerprint = ($fingerprint | Select-Object -Last 1).Trim()
if ($fingerprint -notmatch '^[a-f0-9]{64}$') { throw 'LAN certificate fixture returned an invalid fingerprint.' }

$sourceRoot = Split-Path -Parent $PSScriptRoot
$packageRoot = Join-Path $sourceRoot 'src/main/java/io/github/sukeyase/myhub/mobile'
$endpointSource = Join-Path $packageRoot 'LanEndpoint.java'
$testSource = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile/LanEndpointRegression.java'
$pairLinkSource = Join-Path $packageRoot 'PairLink.java'
$pairLinkTest = Join-Path $PSScriptRoot 'io/github/sukeyase/myhub/mobile/PairLinkRegression.java'
& $javac --release 8 -encoding UTF-8 -d $classes $endpointSource $pairLinkSource $testSource $pairLinkTest
if ($LASTEXITCODE -ne 0) { throw "javac exited with code $LASTEXITCODE" }
& $java -classpath $classes 'io.github.sukeyase.myhub.mobile.LanEndpointRegression' $certificate $fingerprint
if ($LASTEXITCODE -ne 0) { throw "LAN endpoint regression runner exited with code $LASTEXITCODE" }
& $java -classpath $classes 'io.github.sukeyase.myhub.mobile.PairLinkRegression'
if ($LASTEXITCODE -ne 0) { throw "Pair link regression runner exited with code $LASTEXITCODE" }
