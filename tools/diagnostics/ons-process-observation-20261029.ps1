[CmdletBinding(PositionalBinding = $false)]
param(
    [Parameter(Mandatory)][ValidateSet('1', '2')][string]$Step,
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$')][string]$RunId,
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$')][string]$Step1RunId
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectRoot = 'C:\Users\34036\Desktop\codex\GreenResourcesManager'
$Results = Join-Path $ProjectRoot 'deepseek-tasks\results'
$Engine = Join-Path $ProjectRoot '.grm-workspaces\game-engine-downloads-20261028\onsyuri_v0.7.6_x64_win.exe'
$Root = Join-Path $ProjectRoot '.grm-workspaces\qa-engine-menu-20261028\fixtures\中文 空格\ONS-r2'
$Font = 'C:\Windows\Fonts\msyh.ttc'
$Fixture = Join-Path $Root '0.txt'
$OnscriptArgs = Join-Path $Root 'ons_args'
if (-not [string]::Equals([IO.Path]::GetFullPath($PSScriptRoot), [IO.Path]::GetFullPath((Join-Path $ProjectRoot '.grm-tools')), [StringComparison]::OrdinalIgnoreCase)) { throw 'Use the fixed project .grm-tools location.' }
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'PowerShell 7+ is required for ProcessStartInfo.ArgumentList.' }
if (($Step -eq '1' -and $Step1RunId) -or ($Step -eq '2' -and (-not $Step1RunId -or $Step1RunId -eq $RunId))) { throw 'Step 2 needs a different explicit Step1RunId.' }
if (-not [IO.Directory]::Exists($Results)) { throw 'Fixed results directory is absent.' }

$RootArg = if ($Step -eq '1') { $Root } else { '.' }
$Argv = [string[]]@('--root', $RootArg, '--font', $Font)
$Stem = "ons-process-observer-20261029-step$Step-$RunId"
$Files = [ordered]@{
    manifest = Join-Path $Results "$Stem-process.jsonl"
    pipeOut = Join-Path $Results "$Stem-pipe-stdout.txt"
    pipeErr = Join-Path $Results "$Stem-pipe-stderr.txt"
    beforeOut = Join-Path $Results "$Stem-root-stdout-before.txt"
    beforeErr = Join-Path $Results "$Stem-root-stderr-before.txt"
    afterOut = Join-Path $Results "$Stem-root-stdout-after.txt"
    afterErr = Join-Path $Results "$Stem-root-stderr-after.txt"
}

function Get-ErrorData([System.Exception]$Exception) {
    $native = $null
    for ($e = $Exception; $null -ne $e; $e = $e.InnerException) {
        if ($e -is [ComponentModel.Win32Exception]) { $native = [int]$e.NativeErrorCode; break }
    }
    return [ordered]@{ type = $Exception.GetType().FullName; message = $Exception.Message; nativeErrorCode = $native }
}
function Write-Event([string]$Name, [System.Collections.IDictionary]$Data) {
    $row = [ordered]@{ utc = [DateTimeOffset]::UtcNow.ToString('o'); event = $Name; data = $Data }
    $script:Writer.WriteLine((ConvertTo-Json -InputObject $row -Depth 8 -Compress))
    $script:Writer.Flush(); $script:Manifest.Flush($true)
}
function Write-NewText([string]$Path, [AllowEmptyString()][string]$Text) {
    $stream = [IO.FileStream]::new($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read)
    $writer = [IO.StreamWriter]::new($stream, [Text.UTF8Encoding]::new($false))
    try { $writer.Write($Text); $writer.Flush(); $stream.Flush($true) } finally { $writer.Dispose() }
}
function Copy-RootLog([string]$Source, [string]$Destination) {
    if ([IO.Directory]::Exists($Source)) { throw "Root log path is a directory: $Source" }
    if (-not [IO.File]::Exists($Source)) { return [ordered]@{ status = 'absent'; source = $Source; snapshot = $null } }
    $logStream = $null; $output = $null
    try {
        $share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
        $logStream = [IO.FileStream]::new($Source, [IO.FileMode]::Open, [IO.FileAccess]::Read, $share)
        $output = [IO.FileStream]::new($Destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read)
        $logStream.CopyTo($output); $output.Flush($true)
        return [ordered]@{ status = 'copied'; source = $Source; snapshot = $Destination; byteLength = [long]$output.Length }
    } finally {
        if ($null -ne $output) { $output.Dispose() }
        if ($null -ne $logStream) { $logStream.Dispose() }
    }
}
function Get-Step1Final([string]$PreviousRunId) {
    $path = Join-Path $Results "ons-process-observer-20261029-step1-$PreviousRunId-process.jsonl"
    if (-not [IO.File]::Exists($path)) { throw 'Step 1 manifest is absent.' }
    $final = $null
    foreach ($line in [IO.File]::ReadLines($path)) {
        if ($line) { $row = ConvertFrom-Json -InputObject $line -ErrorAction Stop; if ($row.event -eq 'final') { $final = $row.data } }
    }
    if ($null -eq $final -or $final.status -ne 'EXITED' -or -not $final.processExited -or
        -not $final.pipeCaptureComplete -or -not $final.beforeLogsComplete -or -not $final.afterLogsComplete) {
        throw 'Step 2 requires complete Step 1 process, pipe, and root-log evidence.'
    }
    return [ordered]@{ manifest = $path; runId = $PreviousRunId; complete = $true }
}
function Get-WindowData([Diagnostics.Process]$ProcessObject) {
    try { $ProcessObject.Refresh(); return [ordered]@{ status = 'available'; handle = $ProcessObject.MainWindowHandle.ToInt64(); title = $ProcessObject.MainWindowTitle } }
    catch { return [ordered]@{ status = 'unavailable' } }
}
function Save-PipeTask($Task, [string]$Path) {
    if ($null -eq $Task) { return [ordered]@{ status = 'unavailable'; path = $null } }
    if ($Task.Status -eq [Threading.Tasks.TaskStatus]::RanToCompletion) {
        $text = $Task.GetAwaiter().GetResult(); Write-NewText $Path $text
        return [ordered]@{ status = 'saved'; path = $Path; characters = $text.Length }
    }
    if ($Task.IsFaulted) { return [ordered]@{ status = 'reader_faulted'; path = $null } }
    return [ordered]@{ status = 'pending'; path = $null }
}

$script:Manifest = $null; $script:Writer = $null
try {
    $script:Manifest = [IO.FileStream]::new($Files.manifest, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read)
    $script:Writer = [IO.StreamWriter]::new($script:Manifest, [Text.UTF8Encoding]::new($false))
} catch {
    [Console]::Out.WriteLine("STATUS=OUTPUT_EXISTS_OR_CREATE_FAILED; no process started; manifest=$($Files.manifest)")
    return [pscustomobject]@{ Status = 'OUTPUT_EXISTS_OR_CREATE_FAILED'; ProcessId = $null; ManifestPath = $Files.manifest }
}

$Process = $null
$Started = $false; $Exited = $false; $PidValue = $null
$StartLocal = $null; $StartUtc = $null; $StartTimeStatus = 'unavailable'; $PidStatus = 'unavailable'; $OutTask = $null; $ErrTask = $null
$ExitDecimal = $null; $ExitHex = $null; $PipeComplete = $false
$BeforeComplete = $false; $AfterComplete = $false
$Status = 'NOT_STARTED'; $Phase = 'preflight'; $ErrorData = $null
try {
    Write-Event 'prepared' ([ordered]@{
        step = $Step; runId = $RunId; engine = $Engine; cwd = $Root; rootArg = $RootArg
        font = $Font; argvTokens = $Argv; environmentModified = $false; actualArgvParsed = $false
    })
    foreach ($key in @('pipeOut','pipeErr','beforeOut','beforeErr','afterOut','afterErr')) {
        $path = [string]$Files[$key]
        if ([IO.File]::Exists($path) -or [IO.Directory]::Exists($path)) { throw "Create-new evidence path exists: $path" }
    }
    if (-not [IO.File]::Exists($Engine) -or -not [IO.Directory]::Exists($Root) -or -not [IO.File]::Exists($Fixture) -or
        -not [IO.File]::Exists($Font) -or [IO.File]::Exists($OnscriptArgs) -or [IO.Directory]::Exists($OnscriptArgs)) { throw 'Fixed engine/root/0.txt/font preflight failed or ons_args exists.' }
    if ($Step -eq '2') { Write-Event 'step2_precondition' (Get-Step1Final $Step1RunId) }

    $before = @()
    foreach ($spec in @(
        [ordered]@{ source = (Join-Path $Root 'stdout.txt'); target = $Files.beforeOut },
        [ordered]@{ source = (Join-Path $Root 'stderr.txt'); target = $Files.beforeErr }
    )) {
        $row = Copy-RootLog $spec.source $spec.target
        $before += $row; Write-Event 'root_log_before' $row
    }
    $BeforeComplete = ($before.Count -eq 2)

    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $Engine; $info.WorkingDirectory = $Root
    $info.UseShellExecute = $false; $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true; $info.CreateNoWindow = $false
    foreach ($token in $Argv) { $info.ArgumentList.Add($token) }
    $Process = [Diagnostics.Process]::new(); $Process.StartInfo = $info
    $Phase = 'process_start'; $startRequested = [DateTimeOffset]::UtcNow.ToString('o')
    if (-not $Process.Start()) {
        $Status = 'START_FAILED'
        Write-Event 'start_failed' ([ordered]@{ processId = $null; startReturned = $false; startRequestedUtc = $startRequested })
    } else {
        $Started = $true
        try { $PidValue = [int]$Process.Id; $PidStatus = 'available' } catch { }
        try { $StartLocal = $Process.StartTime.ToString('o'); $StartUtc = $Process.StartTime.ToUniversalTime().ToString('o'); $StartTimeStatus = 'available' } catch { }
        $Phase = 'pipe_read_start'
        try { $OutTask = $Process.StandardOutput.ReadToEndAsync() } catch { $ErrorData = Get-ErrorData $_.Exception }
        try { $ErrTask = $Process.StandardError.ReadToEndAsync() } catch { if ($null -eq $ErrorData) { $ErrorData = Get-ErrorData $_.Exception } }

        $actual = [ordered]@{ status = 'unavailable'; actualArgvParsed = $false }
        if ($null -ne $PidValue) {
            try {
                $rows = @(Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $PidValue" -ErrorAction Stop)
                if ($rows.Count -eq 1) { $actual = [ordered]@{ status = 'available'; executablePath = $rows[0].ExecutablePath; commandLine = $rows[0].CommandLine; parentProcessId = $rows[0].ParentProcessId; actualArgvParsed = $false } }
            } catch { }
        }
        Write-Event 'process_started' ([ordered]@{
            processId = $PidValue; processIdStatus = $PidStatus; processStartTimeLocal = $StartLocal
            processStartTimeUtc = $StartUtc; processStartTimeStatus = $StartTimeStatus
            startRequestedUtc = $startRequested; plannedFileName = $Engine; plannedArgumentTokens = $Argv
            plannedWorkingDirectory = $Root; actualProcessMetadata = $actual
            useShellExecute = $info.UseShellExecute; createNoWindow = $info.CreateNoWindow
            pipeReadStartError = $ErrorData; actualArgvParsed = $false
        })

        $Phase = 'wait_10000'; $timer = [Diagnostics.Stopwatch]::StartNew()
        $firstWait = $Process.WaitForExit(10000); $timer.Stop()
        Write-Event 'wait_10000ms' ([ordered]@{ waitReturned = [bool]$firstWait; actualWaitMilliseconds = $timer.ElapsedMilliseconds })
        $Process.Refresh(); $Exited = [bool]$Process.HasExited
        if (-not $Exited) {
            $window = Get-WindowData $Process
            Write-Event 'READY' ([ordered]@{ processId = $PidValue; window = $window })
            [Console]::Out.WriteLine("READY step$Step runId=$RunId pid=$(if ($null -ne $PidValue) { $PidValue } else { 'UNAVAILABLE' }); inspect/close this visible child normally.")
            [Console]::Out.Flush()
            $Phase = 'wait_after_READY_60000'; $timer = [Diagnostics.Stopwatch]::StartNew()
            $readyWait = $Process.WaitForExit(60000); $timer.Stop()
            Write-Event 'wait_after_READY_max_60000ms' ([ordered]@{ waitReturned = [bool]$readyWait; actualWaitMilliseconds = $timer.ElapsedMilliseconds })
            $Process.Refresh(); $Exited = [bool]$Process.HasExited
            if (-not $Exited) { $Status = 'LIVE_AFTER_60S' }
        }

        if ($Exited) {
            try {
                $ExitDecimal = [int]$Process.ExitCode
                $bits = [BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$ExitDecimal), 0)
                $ExitHex = '0x' + $bits.ToString('X8'); $Status = 'EXITED'
                Write-Event 'process_exited' ([ordered]@{ processId = $PidValue; exitCodeSignedDecimal = $ExitDecimal; exitCodeHex = $ExitHex })
            } catch { $Status = 'EXITED_EXITCODE_UNAVAILABLE'; Write-Event 'exit_code_unavailable' (Get-ErrorData $_.Exception) }

            $pipeError = $null
            try { [void][Threading.Tasks.Task]::WaitAll([Threading.Tasks.Task[]]@($OutTask,$ErrTask), 5000) }
            catch { $pipeError = Get-ErrorData $_.Exception }
            $outRecord = Save-PipeTask $OutTask $Files.pipeOut
            $errRecord = Save-PipeTask $ErrTask $Files.pipeErr
            $PipeComplete = ($outRecord.status -eq 'saved' -and $errRecord.status -eq 'saved')
            Write-Event 'pipe_capture_after_exit' ([ordered]@{ complete = $PipeComplete; stdout = $outRecord; stderr = $errRecord; boundedReaderWaitMilliseconds = 5000; readerWaitError = $pipeError })
        } else {
            $outTaskStatus = if ($null -ne $OutTask) { $OutTask.Status.ToString() } else { 'unavailable' }
            $errTaskStatus = if ($null -ne $ErrTask) { $ErrTask.Status.ToString() } else { 'unavailable' }
            Write-Event 'pipe_capture_pending_at_return' ([ordered]@{
                stdoutTaskStatus = $outTaskStatus; stderrTaskStatus = $errTaskStatus
                awaitedAfterTimeout = $false
            })
        }

        $after = @()
        foreach ($spec in @(
            [ordered]@{ source = (Join-Path $Root 'stdout.txt'); target = $Files.afterOut },
            [ordered]@{ source = (Join-Path $Root 'stderr.txt'); target = $Files.afterErr }
        )) {
            $row = Copy-RootLog $spec.source $spec.target
            $after += $row; Write-Event 'root_log_after' $row
        }
        $AfterComplete = ($after.Count -eq 2)
    }
}
catch {
    $ErrorData = Get-ErrorData $_.Exception
    if ($Started) { if ($Status -ne 'LIVE_AFTER_60S') { $Status = 'OBSERVATION_ERROR' } }
    elseif ($Phase -eq 'process_start') { $Status = 'START_FAILED' }
    else { $Status = 'SETUP_FAILED' }
    try { Write-Event 'error' ([ordered]@{ status = $Status; phase = $Phase; processId = $PidValue; error = $ErrorData; noKillOrTerminate = $true; noSecondLaunch = $true }) }
    catch { [Console]::Error.WriteLine("Observer error; knownPid=$PidValue; no termination issued.") }
}
finally {
    $final = [ordered]@{
        status = $Status; processStarted = $Started; processExited = $Exited; processId = $PidValue
        exitCodeSignedDecimal = $ExitDecimal; exitCodeHex = $ExitHex; pipeCaptureComplete = $PipeComplete
        beforeLogsComplete = $BeforeComplete; afterLogsComplete = $AfterComplete
        step = $Step; runId = $RunId; step1RunId = $Step1RunId; manifestPath = $Files.manifest
        noKillOrTerminate = $true; noSecondLaunch = $true
    }
    try { Write-Event 'final' $final; $script:Writer.Flush(); $script:Manifest.Flush($true) } catch { }
    if ($null -ne $script:Writer) { $script:Writer.Dispose() }
    if ($null -ne $script:Manifest) { $script:Manifest.Dispose() }
    if ($null -ne $Process -and (-not $Started -or $Exited)) { $Process.Dispose() }
}
[Console]::Out.WriteLine("STATUS=$($final.status); pid=$(if ($null -ne $PidValue) { $PidValue } else { 'NOT_CREATED' }); manifest=$($Files.manifest)")
return [pscustomobject]$final
