using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.Serialization.Json;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Xml;

namespace GrmGameProcessTracker
{
    internal static class Program
    {
        private const int MaxFrameBytes = 256 * 1024;
        private const int MaxJsonDepth = 16;
        private const int MaxJsonNodes = 20000;
        private const uint ProcessQueryLimitedInformation = 0x1000;
        private const uint ProcessSynchronize = 0x00100000;
        private const uint ProcessTerminate = 0x0001;
        private const uint TokenQuery = 0x0008;
        private const uint JobObjectBasicProcessIdList = 3;
        private const uint ProcThreadAttributeJobList = 0x0002000D;
        private const uint ExtendedStartupInfoPresent = 0x00080000;
        private const uint HandleFlagInherit = 0x00000001;
        private const uint FileReadAttributes = 0x00000080;
        private const uint FileShareRead = 0x00000001;
        private const uint FileShareWrite = 0x00000002;
        private const uint FileShareDelete = 0x00000004;
        private const uint OpenExisting = 3;
        private const uint Th32csSnapProcess = 0x00000002;
        private const uint WaitObject0 = 0;
        private const uint WaitTimeout = 258;
        private const uint WaitFailed = 0xFFFFFFFF;
        private const uint Infinite = 0xFFFFFFFF;
        private const int ErrorNotSupported = 50;
        private const int ErrorCallNotImplemented = 120;
        private const int ErrorInsufficientBuffer = 122;
        private const int ErrorNoMoreFiles = 18;
        private const uint StillActive = 259;

        private static int Main(string[] args)
        {
            try
            {
                return new TrackerServer().Run();
            }
            catch
            {
                WriteDiagnostic("HELPER_EXIT");
                return 2;
            }
        }

        private static void WriteDiagnostic(string code)
        {
            try
            {
                string safe = code == null ? "ERROR" : code;
                if (safe.Length > 48) safe = safe.Substring(0, 48);
                Console.Error.WriteLine(safe);
            }
            catch { }
        }

        private sealed class TrackerServer
        {
            private readonly object stateLock = new object();
            private readonly object outputLock = new object();
            private readonly object eventOutputLock = new object();
            private readonly Stream input = Console.OpenStandardInput();
            private readonly Stream output = Console.OpenStandardOutput();
            private readonly Dictionary<string, Candidate> candidates = new Dictionary<string, Candidate>(StringComparer.Ordinal);
            private readonly Dictionary<string, Binding> bindings = new Dictionary<string, Binding>(StringComparer.Ordinal);
            private IntPtr jobHandle = IntPtr.Zero;
            private IntPtr rootProcessHandle = IntPtr.Zero;
            private int rootPid;
            private int parentPid;
            private ProcessIdentity parentIdentity;
            private ImageIdentity helperImageIdentity;
            private string helperImagePath;
            private ulong rootCreationTime;
            private bool rootCreationTimeValid;
            private readonly string currentUserSid = CurrentUserSid();
            private readonly int currentSessionId = CurrentSessionId();
            private ImageIdentity expectedImageIdentity;
            private string expectedImagePath;
            private bool initSeen;
            private bool initialized;
            private bool helloComplete;
            private bool released;
            private bool discoveryCancelled;
            private bool discoveryFinished;
            private CancellationTokenSource discoveryCancellation;
            private long eventSequence;
            private long lastSnapshotTimestamp;
            private string token;
            private Binding committedBinding;
            private string activeBindNonce;

            public TrackerServer()
            {
                helperImagePath = QueryImagePath(Native.GetCurrentProcess());
                helperImageIdentity = TryGetImageIdentity(helperImagePath);
            }

            public int Run()
            {
                SendGreeting();
                while (!released)
                {
                    byte[] frame;
                    try
                    {
                        frame = ReadFrame(input);
                    }
                    catch (EndOfStreamException)
                    {
                        Cleanup();
                        return 0;
                    }
                    catch (Exception)
                    {
                        WriteDiagnostic("BAD_FRAME");
                        Cleanup();
                        return 3;
                    }
                    if (frame == null)
                    {
                        Cleanup();
                        return 0;
                    }

                    Dictionary<string, object> request;
                    try
                    {
                        request = ReadObject(frame);
                    }
                    catch (Exception)
                    {
                        WriteDiagnostic("BAD_JSON");
                        Cleanup();
                        return 3;
                    }

                    try
                    {
                        if (!helloComplete)
                        {
                            HandleHello(request);
                        }
                        else
                        {
                            HandleRequest(request);
                        }
                    }
                    catch (ProtocolException ex)
                    {
                        if (helloComplete) SendError(StringValue(request, "requestId", false), ex.Code, 0);
                        else
                        {
                            WriteDiagnostic("BAD_HELLO");
                            Cleanup();
                            return 4;
                        }
                    }
                    catch (Exception)
                    {
                        if (helloComplete) SendError(StringValue(request, "requestId", false), "INTERNAL_ERROR", 0);
                        WriteDiagnostic("REQUEST_ERROR");
                    }
                }
                Cleanup();
                return 0;
            }

            private void SendGreeting()
            {
                Dictionary<string, object> greeting = Object(
                    "v", 1,
                    "op", "hello",
                    "capabilities", new List<object> { "job-start", "candidate-snapshot", "monotonic-sample", "cancel-discovery" });
                SendFrame(greeting);
            }

            private void HandleHello(Dictionary<string, object> request)
            {
                RequireExactKeys(request, "v", "op", "token");
                if (IntegerValue(request, "v") != 1 || StringValue(request, "op", true) != "hello")
                    throw new ProtocolException("BAD_PROTOCOL");
                string suppliedToken = StringValue(request, "token", true);
                if (!IsHexToken(suppliedToken)) throw new ProtocolException("BAD_TOKEN");
                token = suppliedToken;
                helloComplete = true;
                SendFrame(Object("v", 1, "op", "hello", "token", token, "ok", true,
                    "capabilities", new List<object> { "job-start", "candidate-snapshot", "monotonic-sample", "cancel-discovery" }));
            }

            private void HandleRequest(Dictionary<string, object> request)
            {
                RequireExactKeys(request, "v", "token", "requestId", "op", "payload");
                if (IntegerValue(request, "v") != 1) throw new ProtocolException("BAD_PROTOCOL");
                if (!String.Equals(StringValue(request, "token", true), token, StringComparison.Ordinal))
                    throw new ProtocolException("BAD_TOKEN");
                string requestId = StringValue(request, "requestId", true);
                if (requestId.Length > 64) throw new ProtocolException("BAD_REQUEST_ID");
                string op = StringValue(request, "op", true);
                Dictionary<string, object> payload = ObjectValue(request, "payload");

                switch (op)
                {
                    case "init": HandleInit(requestId, payload); break;
                    case "cancelDiscovery": HandleCancelDiscovery(requestId, payload); break;
                    case "list": HandleList(requestId, payload); break;
                    case "prepareBind": HandlePrepareBind(requestId, payload); break;
                    case "commitBind": HandleCommitBind(requestId, payload); break;
                    case "abortBind": HandleAbortBind(requestId, payload); break;
                    case "sample": HandleSample(requestId, payload); break;
                    case "terminate": HandleTerminate(requestId, payload); break;
                    case "minimize": HandleMinimize(requestId, payload); break;
                    case "release": HandleRelease(requestId, payload); break;
                    default: throw new ProtocolException("UNKNOWN_OPERATION");
                }
            }

            private void HandleInit(string requestId, Dictionary<string, object> payload)
            {
                if (initSeen) { SendError(requestId, "INIT_ALREADY_USED", 0); return; }
                initSeen = true;
                string mode = StringValue(payload, "mode", true);
                if (mode == "observe-only")
                {
                    RequireExactKeys(payload, "mode");
                    initialized = true;
                    parentPid = ReadParentPid();
                    parentIdentity = CaptureProcessIdentity(parentPid);
                    SendSuccess(requestId, Object("mode", mode));
                    return;
                }
                if (mode != "launch-child") { SendError(requestId, "INVALID_ARGUMENT", 0); return; }
                RequireExactKeys(payload, "mode", "command", "args", "cwd", "expectedImage");
                string command = StringValue(payload, "command", true);
                string cwd = StringValue(payload, "cwd", true);
                string expected = NullableStringValue(payload, "expectedImage");
                List<string> arguments = StringArray(payload, "args", 64, 8192);
                string validation = ValidateLaunchInput(command, arguments, cwd, expected);
                if (validation != null) { SendError(requestId, validation, 0); return; }

                string commandPath = Path.GetFullPath(command);
                expectedImagePath = expected == null ? null : Path.GetFullPath(expected);
                expectedImageIdentity = expectedImagePath == null ? null : TryGetImageIdentity(expectedImagePath);
                bool expectedIsLauncher = expectedImageIdentity != null &&
                    (String.Equals(expectedImagePath, commandPath, StringComparison.OrdinalIgnoreCase) ||
                     SameImage(expectedImageIdentity, TryGetImageIdentity(commandPath)));
                parentPid = ReadParentPid();
                parentIdentity = CaptureProcessIdentity(parentPid);
                string startMode;
                string startCode;
                int win32Error;
                if (!TryStartRoot(command, arguments, cwd, out startMode, out startCode, out win32Error))
                {
                    SendError(requestId, startCode, win32Error);
                    return;
                }

                initialized = true;
                SendSuccess(requestId, Object(
                    "mode", startMode,
                    "rootPid", rootPid,
                    "rootCreationTime", rootCreationTime.ToString(CultureInfo.InvariantCulture)));

                if (startMode == "job" && expectedImageIdentity != null && !expectedIsLauncher && rootCreationTimeValid)
                {
                    discoveryCancellation = new CancellationTokenSource();
                    CancellationToken cancellation = discoveryCancellation.Token;
                    Thread discoveryThread = new Thread(delegate() { RunDiscovery(cancellation); });
                    discoveryThread.IsBackground = true;
                    discoveryThread.Name = "GRM process discovery";
                    discoveryThread.Start();
                }
                else
                {
                    discoveryFinished = true;
                    string manualReason;
                    if (expected == null) manualReason = "NO_EXPECTED_IMAGE";
                    else if (expectedImageIdentity == null) manualReason = "EXPECTED_IMAGE_UNRESOLVED";
                    else if (expectedIsLauncher) manualReason = "EXPECTED_IMAGE_IS_LAUNCHER";
                    else if (!rootCreationTimeValid) manualReason = "ROOT_IDENTITY_UNAVAILABLE";
                    else manualReason = startCode ?? "JOB_UNAVAILABLE";
                    EmitDiscoveryComplete(null, manualReason);
                }
            }

            private static string ValidateLaunchInput(string command, List<string> arguments, string cwd, string expected)
            {
                if (String.IsNullOrWhiteSpace(command) || String.IsNullOrWhiteSpace(cwd)) return "INVALID_ARGUMENT";
                if (!Path.IsPathRooted(command) || !Path.IsPathRooted(cwd)) return "INVALID_ARGUMENT";
                if (!String.Equals(Path.GetExtension(command), ".exe", StringComparison.OrdinalIgnoreCase)) return "INVALID_ARGUMENT";
                if (expected != null && (String.IsNullOrWhiteSpace(expected) || !Path.IsPathRooted(expected) ||
                    !String.Equals(Path.GetExtension(expected), ".exe", StringComparison.OrdinalIgnoreCase))) return "INVALID_ARGUMENT";
                if (command.IndexOf('\0') >= 0 || cwd.IndexOf('\0') >= 0 || (expected != null && expected.IndexOf('\0') >= 0)) return "INVALID_ARGUMENT";
                try
                {
                    Path.GetFullPath(command);
                    Path.GetFullPath(cwd);
                    if (expected != null) Path.GetFullPath(expected);
                }
                catch { return "INVALID_ARGUMENT"; }
                if (!Directory.Exists(cwd)) return "WORKING_DIRECTORY_UNAVAILABLE";
                if (arguments == null || arguments.Count > 64) return "INVALID_ARGUMENT";
                foreach (string arg in arguments)
                {
                    if (arg == null || arg.IndexOf('\0') >= 0 || arg.Length > 8192) return "INVALID_ARGUMENT";
                }
                string commandLine = BuildCommandLine(command, arguments);
                if (commandLine == null || commandLine.Length > 32766) return "COMMAND_LINE_TOO_LONG";
                return null;
            }

            private static string BuildCommandLine(string command, List<string> arguments)
            {
                StringBuilder builder = new StringBuilder();
                AppendQuotedArgument(builder, command);
                foreach (string argument in arguments)
                {
                    builder.Append(' ');
                    AppendQuotedArgument(builder, argument);
                    if (builder.Length > 32766) return null;
                }
                return builder.ToString();
            }

            private static void AppendQuotedArgument(StringBuilder builder, string value)
            {
                builder.Append('"');
                int backslashes = 0;
                for (int i = 0; i < value.Length; i++)
                {
                    char ch = value[i];
                    if (ch == '\\') { backslashes++; continue; }
                    if (ch == '"')
                    {
                        builder.Append('\\', backslashes * 2 + 1);
                        builder.Append('"');
                        backslashes = 0;
                        continue;
                    }
                    if (backslashes > 0) { builder.Append('\\', backslashes); backslashes = 0; }
                    builder.Append(ch);
                }
                if (backslashes > 0) builder.Append('\\', backslashes * 2);
                builder.Append('"');
            }

            private bool TryStartRoot(string command, List<string> arguments, string cwd,
                out string startMode, out string failureCode, out int win32Error)
            {
                startMode = null;
                failureCode = null;
                win32Error = 0;
                IntPtr createdJob = Native.CreateJobObject(IntPtr.Zero, null);
                if (createdJob == IntPtr.Zero)
                {
                    int error = Marshal.GetLastWin32Error();
                    if (IsExplicitCapabilityFailure(error))
                    {
                        if (!CreateRootWithoutJob(command, arguments, cwd, out failureCode, out win32Error)) return false;
                        startMode = "manual";
                        jobHandle = IntPtr.Zero;
                        return true;
                    }
                    failureCode = "JOB_CREATE_FAILED";
                    win32Error = error;
                    return false;
                }
                Native.SetHandleInformation(createdJob, HandleFlagInherit, 0);

                IntPtr attributeList = IntPtr.Zero;
                IntPtr attributeBytes = IntPtr.Zero;
                IntPtr size = IntPtr.Zero;
                bool attributeListInitialized = false;
                try
                {
                    Native.InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
                    int sizeError = Marshal.GetLastWin32Error();
                    if (size.ToInt64() <= 0)
                    {
                        if (!IsExplicitCapabilityFailure(sizeError))
                        {
                            failureCode = "JOB_ATTRIBUTES_UNAVAILABLE";
                            win32Error = sizeError;
                            return false;
                        }
                        if (!CreateRootWithoutJob(command, arguments, cwd, out failureCode, out win32Error)) return false;
                        startMode = "manual";
                        return true;
                    }
                    attributeList = Marshal.AllocHGlobal(size);
                    if (!Native.InitializeProcThreadAttributeList(attributeList, 1, 0, ref size))
                    {
                        int error = Marshal.GetLastWin32Error();
                        if (!IsExplicitCapabilityFailure(error))
                        {
                            failureCode = "JOB_ATTRIBUTES_UNAVAILABLE";
                            win32Error = error;
                            return false;
                        }
                        if (!CreateRootWithoutJob(command, arguments, cwd, out failureCode, out win32Error)) return false;
                        startMode = "manual";
                        return true;
                    }
                    attributeListInitialized = true;
                    attributeBytes = Marshal.AllocHGlobal(IntPtr.Size);
                    Marshal.WriteIntPtr(attributeBytes, createdJob);
                    if (!Native.UpdateProcThreadAttribute(attributeList, 0, new IntPtr(ProcThreadAttributeJobList),
                        attributeBytes, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero))
                    {
                        int error = Marshal.GetLastWin32Error();
                        if (!IsExplicitCapabilityFailure(error))
                        {
                            failureCode = "JOB_ATTRIBUTES_UNAVAILABLE";
                            win32Error = error;
                            return false;
                        }
                        if (!CreateRootWithoutJob(command, arguments, cwd, out failureCode, out win32Error)) return false;
                        startMode = "manual";
                        return true;
                    }

                    STARTUPINFOEX startup = new STARTUPINFOEX();
                    startup.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
                    startup.lpAttributeList = attributeList;
                    PROCESS_INFORMATION info;
                    StringBuilder commandLine = new StringBuilder(BuildCommandLine(command, arguments));
                    if (!Native.CreateProcess(command, commandLine, IntPtr.Zero, IntPtr.Zero, false,
                        ExtendedStartupInfoPresent, IntPtr.Zero, cwd, ref startup, out info))
                    {
                        failureCode = "PROCESS_CREATE_FAILED";
                        win32Error = Marshal.GetLastWin32Error();
                        return false;
                    }
                    jobHandle = createdJob;
                    createdJob = IntPtr.Zero;
                    AcceptRootProcess(info);
                    startMode = "job";
                    return true;
                }
                finally
                {
                    if (attributeList != IntPtr.Zero)
                    {
                        if (attributeListInitialized)
                        {
                            try { Native.DeleteProcThreadAttributeList(attributeList); } catch { }
                        }
                        Marshal.FreeHGlobal(attributeList);
                    }
                    if (attributeBytes != IntPtr.Zero) Marshal.FreeHGlobal(attributeBytes);
                    if (createdJob != IntPtr.Zero) Native.CloseHandle(createdJob);
                }
            }

            private static bool IsExplicitCapabilityFailure(int error)
            {
                return error == ErrorNotSupported || error == ErrorCallNotImplemented;
            }

            private bool CreateRootWithoutJob(string command, List<string> arguments, string cwd,
                out string failureCode, out int win32Error)
            {
                failureCode = null;
                win32Error = 0;
                STARTUPINFO startup = new STARTUPINFO();
                startup.cb = Marshal.SizeOf(typeof(STARTUPINFO));
                PROCESS_INFORMATION info;
                StringBuilder commandLine = new StringBuilder(BuildCommandLine(command, arguments));
                if (!Native.CreateProcess(command, commandLine, IntPtr.Zero, IntPtr.Zero, false, 0,
                    IntPtr.Zero, cwd, ref startup, out info))
                {
                    failureCode = "PROCESS_CREATE_FAILED";
                    win32Error = Marshal.GetLastWin32Error();
                    return false;
                }
                AcceptRootProcess(info);
                return true;
            }

            private void AcceptRootProcess(PROCESS_INFORMATION info)
            {
                rootProcessHandle = info.hProcess;
                rootPid = unchecked((int)info.dwProcessId);
                if (info.hThread != IntPtr.Zero) Native.CloseHandle(info.hThread);
                FILETIME creation, exit, kernel, user;
                if (Native.GetProcessTimes(rootProcessHandle, out creation, out exit, out kernel, out user))
                {
                    rootCreationTime = ToUInt64(creation);
                    rootCreationTimeValid = rootCreationTime > 0;
                }
            }

            private void RunDiscovery(CancellationToken cancellation)
            {
                Stopwatch watch = Stopwatch.StartNew();
                HashSet<string> matchedInstances = new HashSet<string>(StringComparer.Ordinal);
                string stableInstance = null;
                Candidate stableCandidate = null;
                long stableAt = 0;
                bool ambiguous = false;
                string reason = "NO_UNIQUE_MATCH";
                long nextMs = 0;
                int checks = 0;

                while (checks < 33 && nextMs <= 30000 && !cancellation.IsCancellationRequested)
                {
                    long remaining = nextMs - watch.ElapsedMilliseconds;
                    if (remaining > 0 && cancellation.WaitHandle.WaitOne((int)Math.Min(remaining, Int32.MaxValue))) break;
                    if (cancellation.IsCancellationRequested || watch.ElapsedMilliseconds > 30000) break;
                    checks++;

                    List<Candidate> matches;
                    bool complete;
                    string snapshotReason;
                    if (!ReadJobMatches(out matches, out complete, out snapshotReason))
                    {
                        reason = snapshotReason ?? "JOB_SNAPSHOT_FAILED";
                        DisposeCandidates(matches);
                        break;
                    }
                    if (!complete)
                    {
                        reason = snapshotReason ?? "INCOMPLETE_JOB_SNAPSHOT";
                        DisposeCandidates(matches);
                        break;
                    }

                    if (matches.Count == 1)
                    {
                        Candidate current = matches[0];
                        string identityKey = current.Identity.InstanceKey;
                        matchedInstances.Add(identityKey);
                        if (matchedInstances.Count > 1)
                        {
                            ambiguous = true;
                            reason = "AMBIGUOUS_MATCH_HISTORY";
                            current.Dispose();
                            if (stableCandidate != null) { stableCandidate.Dispose(); stableCandidate = null; }
                            break;
                        }
                        if (String.Equals(stableInstance, identityKey, StringComparison.Ordinal))
                        {
                            current.Dispose();
                            if (watch.ElapsedMilliseconds - stableAt >= 1000 && VerifyCandidateAlive(stableCandidate))
                            {
                                string candidateKey = StoreCandidate(stableCandidate, 30000, true);
                                stableCandidate = null;
                                reason = null;
                                discoveryFinished = true;
                                EmitDiscoveryComplete(candidateKey, null);
                                return;
                            }
                        }
                        else
                        {
                            if (stableCandidate != null) stableCandidate.Dispose();
                            stableInstance = identityKey;
                            stableAt = watch.ElapsedMilliseconds;
                            stableCandidate = current;
                            current = null;
                        }
                    }
                    else
                    {
                        if (matches.Count > 1)
                        {
                            foreach (Candidate item in matches) matchedInstances.Add(item.Identity.InstanceKey);
                            if (matchedInstances.Count > 1) ambiguous = true;
                            reason = ambiguous ? "AMBIGUOUS_MATCH_HISTORY" : "MULTIPLE_MATCHES";
                        }
                        else
                        {
                            reason = "NO_UNIQUE_MATCH";
                        }
                        if (stableCandidate != null) { stableCandidate.Dispose(); stableCandidate = null; }
                        stableInstance = null;
                        stableAt = 0;
                        DisposeCandidates(matches);
                        if (ambiguous) break;
                    }

                    long elapsedAfterCheck = watch.ElapsedMilliseconds;
                    nextMs = elapsedAfterCheck < 2000 ? elapsedAfterCheck + 500 : elapsedAfterCheck + 1000;
                    if (nextMs > 30000) nextMs = 30000;
                    if (elapsedAfterCheck >= 30000) break;
                }

                if (stableCandidate != null) stableCandidate.Dispose();
                if (cancellation.IsCancellationRequested)
                {
                    discoveryCancelled = true;
                    discoveryFinished = true;
                    return;
                }
                discoveryFinished = true;
                EmitDiscoveryComplete(null, ambiguous ? "AMBIGUOUS_MATCH_HISTORY" : reason);
            }

            private bool ReadJobMatches(out List<Candidate> matches, out bool complete, out string reason)
            {
                matches = new List<Candidate>();
                complete = false;
                reason = null;
                if (jobHandle == IntPtr.Zero) { reason = "JOB_UNAVAILABLE"; return false; }
                byte[] buffer = new byte[8 + 64 * 8];
                uint returned;
                if (!Native.QueryInformationJobObject(jobHandle, JobObjectBasicProcessIdList, buffer,
                    (uint)buffer.Length, out returned))
                {
                    reason = "JOB_SNAPSHOT_FAILED";
                    return false;
                }
                uint assigned = BitConverter.ToUInt32(buffer, 0);
                uint listed = BitConverter.ToUInt32(buffer, 4);
                if (assigned > 64 || listed > 64 || assigned != listed)
                {
                    reason = "JOB_LIST_TRUNCATED";
                    complete = false;
                    return true;
                }

                bool unknownMember = false;
                for (int i = 0; i < listed; i++)
                {
                    ulong pid64 = BitConverter.ToUInt64(buffer, 8 + i * 8);
                    if (pid64 == 0 || pid64 > Int32.MaxValue || (int)pid64 == rootPid) continue;
                    Candidate candidate;
                    bool alive;
                    if (!TryOpenCandidate((int)pid64, true, out candidate, out alive))
                    {
                        if (alive) unknownMember = true;
                        continue;
                    }
                    if (!candidate.Identity.IsInJob || candidate.Identity.CreationTime < rootCreationTime ||
                        candidate.Identity.ImagePath.Length > 4096 ||
                        candidate.Identity.SessionId != currentSessionId ||
                        !String.Equals(candidate.Identity.UserSid, currentUserSid, StringComparison.OrdinalIgnoreCase) ||
                        !SameImage(expectedImageIdentity, candidate.Identity.ImageIdentity))
                    {
                        candidate.Dispose();
                        continue;
                    }
                    matches.Add(candidate);
                }
                if (unknownMember)
                {
                    reason = "UNREADABLE_JOB_MEMBER";
                    complete = false;
                    return true;
                }
                complete = true;
                return true;
            }

            private void HandleCancelDiscovery(string requestId, Dictionary<string, object> payload)
            {
                RequireExactKeys(payload);
                lock (stateLock)
                {
                    if (discoveryCancellation != null) discoveryCancellation.Cancel();
                    discoveryCancelled = true;
                    RemoveAutoCandidates();
                }
                SendSuccess(requestId, Object("cancelled", true));
            }

            private void EmitDiscoveryComplete(string candidateKey, string reason)
            {
                lock (stateLock)
                {
                    if (discoveryCancelled || released) return;
                }
                Dictionary<string, object> payload = candidateKey != null
                    ? Object("autoCandidateKey", candidateKey)
                    : Object("reason", reason ?? "MANUAL_SELECTION_REQUIRED");
                SendEvent("autoDiscoveryComplete", payload);
            }

            private void HandleList(string requestId, Dictionary<string, object> payload)
            {
                RequireExactKeys(payload);
                long now = Stopwatch.GetTimestamp();
                if (lastSnapshotTimestamp != 0 && ElapsedMilliseconds(lastSnapshotTimestamp, now) < 500)
                {
                    SendError(requestId, "SNAPSHOT_RATE_LIMITED", 0);
                    return;
                }
                lastSnapshotTimestamp = now;
                lock (stateLock)
                {
                    if (discoveryCancellation != null) discoveryCancellation.Cancel();
                    discoveryCancelled = true;
                    RemoveAllCandidates();
                }

                bool truncated;
                List<Candidate> snapshot = CreateManualSnapshot(out truncated);
                List<object> rows = new List<object>();
                for (int i = 0; i < snapshot.Count; i++)
                {
                    Candidate candidate = snapshot[i];
                    string candidateKey = StoreCandidate(candidate, 30000, false);
                    if (candidateKey == null)
                    {
                        truncated = true;
                        continue;
                    }
                    rows.Add(CandidateProjection(candidate, candidateKey));
                    if (!CandidateListFits(requestId, rows, truncated))
                    {
                        rows.RemoveAt(rows.Count - 1);
                        RemoveCandidate(candidateKey);
                        truncated = true;
                    }
                }
                SendSuccess(requestId, Object("candidates", rows, "truncated", truncated, "expiresInMs", 30000));
            }

            private bool CandidateListFits(string requestId, List<object> rows, bool truncated)
            {
                Dictionary<string, object> value = Object("candidates", rows, "truncated", truncated, "expiresInMs", 30000);
                Dictionary<string, object> frame = Object("v", 1, "token", token, "requestId", requestId, "ok", true, "value", value);
                return WriteObject(frame).Length <= MaxFrameBytes;
            }

            private List<Candidate> CreateManualSnapshot(out bool truncated)
            {
                truncated = false;
                List<Candidate> found = new List<Candidate>();
                IntPtr snapshot = Native.CreateToolhelp32Snapshot(Th32csSnapProcess, 0);
                if (snapshot == new IntPtr(-1)) { truncated = true; return found; }
                Stopwatch timer = Stopwatch.StartNew();
                long deadline = 1500;
                int checkedCount = 0;
                PROCESSENTRY32 entry = new PROCESSENTRY32();
                entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
                bool hasEntry = Native.Process32First(snapshot, ref entry);
                while (hasEntry)
                {
                    if (timer.ElapsedMilliseconds > deadline || checkedCount >= 1024)
                    {
                        truncated = true;
                        break;
                    }
                    checkedCount++;
                    int pid = unchecked((int)entry.th32ProcessID);
                    if (pid > 4 && pid != Native.GetCurrentProcessId() && pid != rootPid)
                    {
                        Candidate candidate;
                        bool alive;
                        if (TryOpenCandidate(pid, false, out candidate, out alive))
                        {
                            if (candidate.Identity.SessionId == currentSessionId &&
                                String.Equals(candidate.Identity.UserSid, currentUserSid, StringComparison.OrdinalIgnoreCase) &&
                                !IsHelperOrParent(candidate.Identity) &&
                                !IsClearlySystemProcess(candidate.Identity.ImagePath, candidate.Identity.SessionId))
                            {
                                string extension = Path.GetExtension(candidate.Identity.ImagePath);
                                if (String.Equals(extension, ".exe", StringComparison.OrdinalIgnoreCase) && candidate.Identity.ImagePath.Length <= 4096)
                                {
                                    candidate.Title = null;
                                    found.Add(candidate);
                                }
                                else
                                {
                                    if (candidate.Identity.ImagePath.Length > 4096) truncated = true;
                                    candidate.Dispose();
                                }
                            }
                            else candidate.Dispose();
                        }
                    }
                    hasEntry = Native.Process32Next(snapshot, ref entry);
                    if (!hasEntry && Marshal.GetLastWin32Error() != ErrorNoMoreFiles) truncated = true;
                }
                Native.CloseHandle(snapshot);

                found.Sort(delegate(Candidate left, Candidate right)
                {
                    bool leftExpected = expectedImageIdentity != null && SameImage(expectedImageIdentity, left.Identity.ImageIdentity);
                    bool rightExpected = expectedImageIdentity != null && SameImage(expectedImageIdentity, right.Identity.ImageIdentity);
                    if (leftExpected != rightExpected) return leftExpected ? -1 : 1;
                    if (left.Identity.IsInJob != right.Identity.IsInJob) return left.Identity.IsInJob ? -1 : 1;
                    int byName = StringComparer.OrdinalIgnoreCase.Compare(left.Identity.DisplayName, right.Identity.DisplayName);
                    if (byName != 0) return byName;
                    return left.Identity.Pid.CompareTo(right.Identity.Pid);
                });
                if (found.Count > 64)
                {
                    truncated = true;
                    for (int i = 64; i < found.Count; i++) found[i].Dispose();
                    found.RemoveRange(64, found.Count - 64);
                }
                PopulateWindowTitles(found, timer, deadline);
                if (timer.ElapsedMilliseconds > deadline) truncated = true;
                return found;
            }

            private void PopulateWindowTitles(List<Candidate> items, Stopwatch timer, long deadline)
            {
                Dictionary<int, string> titles = new Dictionary<int, string>();
                EnumWindowsState state = new EnumWindowsState { Titles = titles, Deadline = deadline, Timer = timer };
                EnumWindowsProc callback = delegate(IntPtr hwnd, IntPtr lParam)
                {
                    EnumWindowsState current = (EnumWindowsState)GCHandle.FromIntPtr(lParam).Target;
                    if (current.Timer.ElapsedMilliseconds > current.Deadline) return false;
                    uint processId;
                    Native.GetWindowThreadProcessId(hwnd, out processId);
                    if (processId == 0 || current.Titles.ContainsKey((int)processId) || !Native.IsWindowVisible(hwnd)) return true;
                    int length = Native.GetWindowTextLength(hwnd);
                    if (length <= 0 || length > 512) return true;
                    StringBuilder title = new StringBuilder(Math.Min(length + 1, 513));
                    int copied = Native.GetWindowText(hwnd, title, title.Capacity);
                    if (copied > 0)
                    {
                        string value = title.ToString();
                        if (value.Length > 256) value = value.Substring(0, 256);
                        current.Titles[(int)processId] = value;
                    }
                    return true;
                };
                GCHandle stateHandle = GCHandle.Alloc(state);
                try { Native.EnumWindows(callback, GCHandle.ToIntPtr(stateHandle)); }
                finally { stateHandle.Free(); }
                foreach (Candidate candidate in items)
                {
                    string title;
                    if (titles.TryGetValue(candidate.Identity.Pid, out title)) candidate.Title = title;
                }
            }

            private static bool IsClearlySystemProcess(string imagePath, int sessionId)
            {
                if (sessionId == 0) return true;
                string name = Path.GetFileName(imagePath);
                string[] protectedNames = { "system", "system idle process", "smss.exe", "csrss.exe", "wininit.exe", "services.exe", "lsass.exe", "winlogon.exe" };
                foreach (string protectedName in protectedNames)
                    if (String.Equals(name, protectedName, StringComparison.OrdinalIgnoreCase)) return true;
                return false;
            }

            private bool IsHelperOrParent(ProcessIdentity identity)
            {
                if (identity == null) return false;
                // Exclude this helper image and the exact parent process; main must provide sibling renderer scope in the M layer.
                if (SameImage(helperImageIdentity, identity.ImageIdentity) ||
                    (!String.IsNullOrEmpty(helperImagePath) && String.Equals(helperImagePath, identity.ImagePath, StringComparison.OrdinalIgnoreCase))) return true;
                if (parentIdentity != null) return SameIdentity(parentIdentity, identity);
                return identity.Pid == parentPid;
            }

            private static string NullableStringValue(Dictionary<string, object> value, string key)
            {
                object item;
                if (!value.TryGetValue(key, out item)) throw new ProtocolException("INVALID_ARGUMENT");
                if (item == null) return null;
                string result = item as string;
                if (result == null) throw new ProtocolException("INVALID_ARGUMENT");
                return result;
            }

            private ProcessIdentity CaptureProcessIdentity(int pid)
            {
                if (pid <= 0) return null;
                Candidate candidate;
                bool alive;
                if (!TryOpenCandidate(pid, false, out candidate, out alive)) return null;
                ProcessIdentity identity = candidate.Identity;
                candidate.Dispose();
                return identity;
            }

            private void HandlePrepareBind(string requestId, Dictionary<string, object> payload)
            {
                RequireExactKeys(payload, "candidateKey");
                string key = StringValue(payload, "candidateKey", true);
                lock (stateLock)
                {
                    ExpireCandidates();
                    if (committedBinding != null) { SendError(requestId, "BINDING_BUSY", 0); return; }
                    if (activeBindNonce != null)
                    {
                        Binding active;
                        if (bindings.TryGetValue(activeBindNonce, out active) && String.Equals(active.Candidate.Key, key, StringComparison.Ordinal))
                        {
                            SendSuccess(requestId, PrepareProjection(active));
                            return;
                        }
                        SendError(requestId, "BINDING_BUSY", 0);
                        return;
                    }
                    Candidate candidate;
                    if (!candidates.TryGetValue(key, out candidate)) { SendError(requestId, "CANDIDATE_STALE", 0); return; }
                    Candidate verified;
                    bool alive;
                    if (!TryReopenAndVerify(candidate, out verified, out alive))
                    {
                        candidates.Remove(key);
                        candidate.Dispose();
                        SendError(requestId, alive ? "CANDIDATE_STALE" : "CANDIDATE_EXITED", 0);
                        return;
                    }
                    candidates.Remove(key);
                    candidate.Dispose();
                    Binding binding = new Binding();
                    binding.Nonce = Guid.NewGuid().ToString("N");
                    binding.Candidate = verified;
                    binding.CreatedAtTicks = Stopwatch.GetTimestamp();
                    binding.Committed = false;
                    bindings.Add(binding.Nonce, binding);
                    activeBindNonce = binding.Nonce;
                    binding.ExpiryTimer = new Timer(ExpireBinding, binding, 5000, Timeout.Infinite);
                    SendSuccess(requestId, PrepareProjection(binding));
                }
            }

            private Dictionary<string, object> PrepareProjection(Binding binding)
            {
                return Object("bindNonce", binding.Nonce, "identity", IdentityProjection(binding.Candidate.Identity),
                    "canTerminate", binding.Candidate.TerminateHandle != IntPtr.Zero);
            }

            private void HandleCommitBind(string requestId, Dictionary<string, object> payload)
            {
                RequireExactKeys(payload, "bindNonce");
                string nonce = StringValue(payload, "bindNonce", true);
                Binding binding;
                lock (stateLock)
                {
                    if (!bindings.TryGetValue(nonce, out binding)) { SendError(requestId, "BINDING_STALE", 0); return; }
                    if (binding.Committed)
                    {
                        SendSuccess(requestId, CommitProjection(binding));
                        return;
                    }
                    if (!String.Equals(activeBindNonce, nonce, StringComparison.Ordinal) ||
                        ElapsedMilliseconds(binding.CreatedAtTicks, Stopwatch.GetTimestamp()) > 5000)
                    {
                        DropBinding(binding);
                        SendError(requestId, "BINDING_STALE", 0);
                        return;
                    }
                    if (!VerifyCandidateAlive(binding.Candidate))
                    {
                        DropBinding(binding);
                        SendError(requestId, "CANDIDATE_EXITED", 0);
                        return;
                    }
                    binding.CancelWaitEvent = Native.CreateEvent(IntPtr.Zero, true, false, null);
                    if (binding.CancelWaitEvent == IntPtr.Zero)
                    {
                        DropBinding(binding);
                        SendError(requestId, "EXIT_MONITOR_UNAVAILABLE", Marshal.GetLastWin32Error());
                        return;
                    }
                    if (binding.ExpiryTimer != null) { binding.ExpiryTimer.Dispose(); binding.ExpiryTimer = null; }
                    binding.OriginTicks = Stopwatch.GetTimestamp();
                    FILETIME confirmedAt;
                    Native.GetSystemTimeAsFileTime(out confirmedAt);
                    binding.ConfirmedAtFileTime = ToUInt64(confirmedAt);
                    binding.Committed = true;
                    committedBinding = binding;
                }
                SendSuccess(requestId, CommitProjection(binding));
                StartExitWait(binding);
            }

            private Dictionary<string, object> CommitProjection(Binding binding)
            {
                return Object("pid", binding.Candidate.Identity.Pid,
                    "confirmedAt", binding.ConfirmedAtFileTime.ToString(CultureInfo.InvariantCulture),
                    "elapsedSeconds", 0,
                    "canTerminate", binding.Candidate.TerminateHandle != IntPtr.Zero);
            }

            private void HandleAbortBind(string requestId, Dictionary<string, object> payload)
            {
                RequireExactKeys(payload, "bindNonce");
                string nonce = StringValue(payload, "bindNonce", true);
                lock (stateLock)
                {
                    Binding binding;
                    if (bindings.TryGetValue(nonce, out binding))
                    {
                        if (binding.Committed) { SendError(requestId, "BINDING_COMMITTED", 0); return; }
                        DropBinding(binding);
                    }
                }
                SendSuccess(requestId, Object("aborted", true));
            }

            private void HandleSample(string requestId, Dictionary<string, object> payload)
            {
                RequireExactKeys(payload, "bindNonce");
                string nonce = StringValue(payload, "bindNonce", true);
                Binding binding;
                bool live;
                int elapsedSeconds;
                lock (stateLock)
                {
                    if (!TryGetCommittedBinding(nonce, out binding)) { SendError(requestId, "BINDING_CHANGED", 0); return; }
                    if (!TryObserveBindingLocked(binding, out live, out elapsedSeconds))
                    {
                        SendError(requestId, "PROCESS_STATE_UNKNOWN", Marshal.GetLastWin32Error());
                        return;
                    }
                }
                SendSuccess(requestId, Object("elapsedSeconds", elapsedSeconds, "live", live));
            }

            private void HandleTerminate(string requestId, Dictionary<string, object> payload)
            {
                RequireExactKeys(payload, "bindNonce");
                string nonce = StringValue(payload, "bindNonce", true);
                Binding binding;
                bool live;
                int elapsedSeconds;
                lock (stateLock)
                {
                    if (!TryGetCommittedBinding(nonce, out binding)) { SendError(requestId, "BINDING_CHANGED", 0); return; }
                    if (!binding.Candidate.Identity.IsInJob || binding.Candidate.TerminateHandle == IntPtr.Zero)
                    {
                        SendError(requestId, "TERMINATION_NOT_OWNED", 0);
                        return;
                    }
                    if (!TryObserveBindingLocked(binding, out live, out elapsedSeconds))
                    {
                        SendError(requestId, "PROCESS_STATE_UNKNOWN", Marshal.GetLastWin32Error());
                        return;
                    }
                    if (!live)
                    {
                        SendSuccess(requestId, Object("terminated", false, "alreadyExited", true, "elapsedSeconds", elapsedSeconds));
                        return;
                    }
                }
                if (!Native.TerminateProcess(binding.Candidate.TerminateHandle, 1))
                {
                    int terminationError = Marshal.GetLastWin32Error();
                    lock (stateLock)
                    {
                        if (TryObserveBindingLocked(binding, out live, out elapsedSeconds) && !live)
                        {
                            SendSuccess(requestId, Object("terminated", false, "alreadyExited", true, "elapsedSeconds", elapsedSeconds));
                            return;
                        }
                    }
                    SendError(requestId, "TERMINATION_FAILED", terminationError);
                    return;
                }
                uint wait = Native.WaitForSingleObject(binding.Candidate.ProcessHandle, 2000);
                if (wait == WaitObject0)
                {
                    lock (stateLock)
                    {
                        if (!TryObserveBindingLocked(binding, out live, out elapsedSeconds))
                        {
                            SendError(requestId, "PROCESS_STATE_UNKNOWN", Marshal.GetLastWin32Error());
                            return;
                        }
                    }
                    if (!live)
                    {
                        SendSuccess(requestId, Object("terminated", true, "elapsedSeconds", elapsedSeconds));
                        return;
                    }
                    SendError(requestId, "TERMINATION_UNCONFIRMED", 0);
                    return;
                }
                SendError(requestId, "TERMINATION_UNCONFIRMED", wait == WaitFailed ? Marshal.GetLastWin32Error() : 0);
            }

            private void HandleMinimize(string requestId, Dictionary<string, object> payload)
            {
                RequireExactKeys(payload, "bindNonce");
                string nonce = StringValue(payload, "bindNonce", true);
                Binding binding;
                lock (stateLock)
                {
                    if (!TryGetCommittedBinding(nonce, out binding)) { SendError(requestId, "BINDING_CHANGED", 0); return; }
                    if (!binding.Candidate.Identity.IsInJob) { SendError(requestId, "MINIMIZE_NOT_OWNED", 0); return; }
                }
                int count = MinimizeWindowsForPid(binding.Candidate.Identity.Pid);
                SendSuccess(requestId, Object("minimizedCount", count));
            }

            private void HandleRelease(string requestId, Dictionary<string, object> payload)
            {
                RequireExactKeys(payload);
                SendSuccess(requestId, Object("released", true));
                released = true;
                Cleanup();
            }

            private int MinimizeWindowsForPid(int pid)
            {
                int count = 0;
                EnumWindowsProc callback = delegate(IntPtr hwnd, IntPtr lParam)
                {
                    uint windowPid;
                    Native.GetWindowThreadProcessId(hwnd, out windowPid);
                    if (windowPid == (uint)pid && Native.IsWindowVisible(hwnd) && Native.ShowWindowAsync(hwnd, 6)) count++;
                    return true;
                };
                Native.EnumWindows(callback, IntPtr.Zero);
                return count;
            }

            private bool TryGetCommittedBinding(string nonce, out Binding binding)
            {
                if (bindings.TryGetValue(nonce, out binding) && binding.Committed && ReferenceEquals(committedBinding, binding)) return true;
                binding = null;
                return false;
            }

            private void StartExitWait(Binding binding)
            {
                Thread thread = new Thread(delegate() { WaitForBoundProcess(binding); });
                thread.IsBackground = true;
                thread.Name = "GRM tracked process wait";
                binding.WaitThread = thread;
                thread.Start();
            }

            private void WaitForBoundProcess(Binding binding)
            {
                IntPtr[] handles = new IntPtr[] { binding.Candidate.ProcessHandle, binding.CancelWaitEvent };
                uint result = Native.WaitForMultipleObjects((uint)handles.Length, handles, false, Infinite);
                if (result != WaitObject0) return;
                int elapsedSeconds;
                lock (stateLock)
                {
                    if (!ReferenceEquals(committedBinding, binding) || binding.ExitSent || released) return;
                    bool live;
                    if (!TryObserveBindingLocked(binding, out live, out elapsedSeconds) || live) return;
                    binding.ExitSent = true;
                }
                int exitCode;
                object exitValue = Native.GetExitCodeProcess(binding.Candidate.ProcessHandle, out exitCode)
                    ? (object)exitCode : null;
                SendEvent("exited", Object("bindNonce", binding.Nonce, "elapsedSeconds", elapsedSeconds, "exitCode", exitValue));
            }

            private bool TryObserveBindingLocked(Binding binding, out bool live, out int elapsedSeconds)
            {
                live = false;
                elapsedSeconds = 0;
                if (binding.ExitTicks > 0)
                {
                    elapsedSeconds = binding.ExitElapsedSeconds;
                    return true;
                }
                uint processState = Native.WaitForSingleObject(binding.Candidate.ProcessHandle, 0);
                if (processState == WaitObject0)
                {
                    binding.ExitTicks = Stopwatch.GetTimestamp();
                    binding.ExitElapsedSeconds = ElapsedSecondsAt(binding.OriginTicks, binding.ExitTicks);
                    elapsedSeconds = binding.ExitElapsedSeconds;
                    return true;
                }
                if (processState == WaitTimeout)
                {
                    live = true;
                    elapsedSeconds = ElapsedSecondsAt(binding.OriginTicks, Stopwatch.GetTimestamp());
                    return true;
                }
                return false;
            }

            private bool TryReopenAndVerify(Candidate source, out Candidate verified, out bool alive)
            {
                verified = null;
                alive = true;
                Candidate current;
                if (!TryOpenCandidate(source.Identity.Pid, false, out current, out alive)) return false;
                if (!SameIdentity(source.Identity, current.Identity) || !IsSameUserAndSession(current.Identity))
                {
                    current.Dispose();
                    return false;
                }
                if (current.Identity.IsInJob && jobHandle != IntPtr.Zero)
                {
                    IntPtr terminate = Native.OpenProcess(ProcessTerminate, false, (uint)current.Identity.Pid);
                    if (terminate != IntPtr.Zero) current.TerminateHandle = terminate;
                }
                verified = current;
                return true;
            }

            private bool VerifyCandidateAlive(Candidate candidate)
            {
                if (candidate == null || candidate.ProcessHandle == IntPtr.Zero) return false;
                if (Native.WaitForSingleObject(candidate.ProcessHandle, 0) != WaitTimeout) return false;
                ProcessIdentity current = ReadIdentity(candidate.ProcessHandle, candidate.Identity.Pid);
                return current != null && current.CreationTime == candidate.Identity.CreationTime &&
                    SameImage(candidate.Identity.ImageIdentity, current.ImageIdentity) &&
                    (!candidate.Identity.IsInJob || IsProcessInJob(candidate.ProcessHandle, jobHandle));
            }

            private bool IsSameUserAndSession(ProcessIdentity identity)
            {
                return identity != null && identity.SessionId == currentSessionId &&
                    String.Equals(identity.UserSid, currentUserSid, StringComparison.OrdinalIgnoreCase);
            }

            private string StoreCandidate(Candidate candidate, int lifetimeMs, bool automatic)
            {
                string key = Guid.NewGuid().ToString("N");
                candidate.Key = key;
                candidate.IsAutoCandidate = automatic;
                lock (stateLock)
                {
                    if (released || (automatic && discoveryCancelled))
                    {
                        candidate.Dispose();
                        return null;
                    }
                    candidate.ExpiresAtTicks = Stopwatch.GetTimestamp() + (long)(lifetimeMs * (double)Stopwatch.Frequency / 1000.0);
                    candidates.Add(key, candidate);
                    candidate.ExpiryTimer = new Timer(ExpireCandidate, candidate, lifetimeMs, Timeout.Infinite);
                }
                return key;
            }

            private void ExpireCandidates()
            {
                List<string> expired = new List<string>();
                long now = Stopwatch.GetTimestamp();
                foreach (KeyValuePair<string, Candidate> pair in candidates)
                    if (pair.Value.ExpiresAtTicks <= now) expired.Add(pair.Key);
                foreach (string key in expired)
                {
                    Candidate candidate = candidates[key];
                    candidates.Remove(key);
                    candidate.Dispose();
                }
            }

            private void ExpireCandidate(object state)
            {
                Candidate candidate = state as Candidate;
                if (candidate == null) return;
                lock (stateLock)
                {
                    Candidate current;
                    if (candidates.TryGetValue(candidate.Key, out current) && ReferenceEquals(current, candidate))
                    {
                        candidates.Remove(candidate.Key);
                        candidate.Dispose();
                    }
                }
            }

            private void RemoveCandidate(string key)
            {
                lock (stateLock)
                {
                    Candidate candidate;
                    if (candidates.TryGetValue(key, out candidate))
                    {
                        candidates.Remove(key);
                        candidate.Dispose();
                    }
                }
            }

            private void ExpireBinding(object state)
            {
                Binding binding = state as Binding;
                if (binding == null) return;
                lock (stateLock)
                {
                    Binding current;
                    if (!binding.Committed && bindings.TryGetValue(binding.Nonce, out current) && ReferenceEquals(current, binding))
                        DropBinding(binding);
                }
            }

            private void RemoveAutoCandidates()
            {
                List<string> remove = new List<string>();
                foreach (KeyValuePair<string, Candidate> pair in candidates)
                    if (pair.Value.IsAutoCandidate) remove.Add(pair.Key);
                foreach (string key in remove)
                {
                    Candidate candidate = candidates[key];
                    candidates.Remove(key);
                    candidate.Dispose();
                }
            }

            private void RemoveAllCandidates()
            {
                foreach (Candidate candidate in candidates.Values) candidate.Dispose();
                candidates.Clear();
            }

            private void DropBinding(Binding binding)
            {
                bindings.Remove(binding.Nonce);
                if (String.Equals(activeBindNonce, binding.Nonce, StringComparison.Ordinal)) activeBindNonce = null;
                if (binding.ExpiryTimer != null) { binding.ExpiryTimer.Dispose(); binding.ExpiryTimer = null; }
                if (binding.Candidate != null) binding.Candidate.Dispose();
                if (binding.CancelWaitEvent != IntPtr.Zero) { Native.CloseHandle(binding.CancelWaitEvent); binding.CancelWaitEvent = IntPtr.Zero; }
            }

            private static void DisposeCandidates(List<Candidate> items)
            {
                if (items == null) return;
                foreach (Candidate item in items) if (item != null) item.Dispose();
            }

            private void SendSuccess(string requestId, Dictionary<string, object> value)
            {
                SendFrame(Object("v", 1, "token", token, "requestId", requestId, "ok", true, "value", value));
            }

            private void SendError(string requestId, string code, int win32Error)
            {
                Dictionary<string, object> response = Object("v", 1, "token", token,
                    "requestId", requestId ?? "invalid", "ok", false, "code", code);
                if (win32Error != 0) response.Add("win32Error", win32Error);
                SendFrame(response);
            }

            private void SendEvent(string eventName, Dictionary<string, object> payload)
            {
                if (String.IsNullOrEmpty(token)) return;
                lock (eventOutputLock)
                {
                    long seq = ++eventSequence;
                    SendFrame(Object("v", 1, "token", token, "event", eventName, "seq", seq, "payload", payload));
                }
            }

            private void SendFrame(Dictionary<string, object> value)
            {
                byte[] json = WriteObject(value);
                if (json.Length < 1 || json.Length > MaxFrameBytes) throw new InvalidOperationException("Frame size");
                byte[] header = BitConverter.GetBytes((uint)json.Length);
                lock (outputLock)
                {
                    output.Write(header, 0, header.Length);
                    output.Write(json, 0, json.Length);
                    output.Flush();
                }
            }

            private static byte[] ReadFrame(Stream stream)
            {
                byte[] header = new byte[4];
                int read = ReadExact(stream, header, 0, header.Length, true);
                if (read == 0) return null;
                uint length = BitConverter.ToUInt32(header, 0);
                if (length < 1 || length > MaxFrameBytes) throw new InvalidDataException("Frame length");
                byte[] payload = new byte[(int)length];
                if (ReadExact(stream, payload, 0, payload.Length, false) != payload.Length) throw new EndOfStreamException();
                return payload;
            }

            private static int ReadExact(Stream stream, byte[] buffer, int offset, int count, bool allowEofAtStart)
            {
                int total = 0;
                while (total < count)
                {
                    int read = stream.Read(buffer, offset + total, count - total);
                    if (read == 0)
                    {
                        if (total == 0 && allowEofAtStart) return 0;
                        throw new EndOfStreamException();
                    }
                    total += read;
                }
                return total;
            }

            private static Dictionary<string, object> ReadObject(byte[] json)
            {
                UTF8Encoding strictUtf8 = new UTF8Encoding(false, true);
                strictUtf8.GetString(json);
                XmlDictionaryReaderQuotas quotas = new XmlDictionaryReaderQuotas();
                quotas.MaxDepth = MaxJsonDepth;
                quotas.MaxStringContentLength = 65536;
                quotas.MaxArrayLength = 2048;
                quotas.MaxBytesPerRead = 4096;
                quotas.MaxNameTableCharCount = 8192;
                using (XmlDictionaryReader reader = JsonReaderWriterFactory.CreateJsonReader(json, 0, json.Length, strictUtf8, quotas, null))
                {
                    reader.MoveToContent();
                    object value = ReadJsonValue(reader, 0, new int[] { 0 });
                    reader.MoveToContent();
                    if (reader.NodeType != XmlNodeType.None && !reader.EOF) throw new InvalidDataException("Trailing JSON");
                    Dictionary<string, object> result = value as Dictionary<string, object>;
                    if (result == null) throw new InvalidDataException("Object required");
                    return result;
                }
            }

            private static object ReadJsonValue(XmlDictionaryReader reader, int depth, int[] nodeCount)
            {
                if (depth > MaxJsonDepth || ++nodeCount[0] > MaxJsonNodes || reader.NodeType != XmlNodeType.Element)
                    throw new InvalidDataException("JSON structure");
                string type = reader.GetAttribute("type");
                if (type == "object")
                {
                    Dictionary<string, object> result = new Dictionary<string, object>(StringComparer.Ordinal);
                    if (reader.IsEmptyElement) { reader.Read(); return result; }
                    reader.ReadStartElement();
                    while (reader.MoveToContent() == XmlNodeType.Element)
                    {
                        string name = reader.LocalName;
                        if (result.ContainsKey(name)) throw new InvalidDataException("Duplicate JSON member");
                        result.Add(name, ReadJsonValue(reader, depth + 1, nodeCount));
                    }
                    reader.ReadEndElement();
                    return result;
                }
                if (type == "array")
                {
                    List<object> result = new List<object>();
                    if (reader.IsEmptyElement) { reader.Read(); return result; }
                    reader.ReadStartElement();
                    while (reader.MoveToContent() == XmlNodeType.Element)
                    {
                        if (reader.LocalName != "item") throw new InvalidDataException("Array member");
                        result.Add(ReadJsonValue(reader, depth + 1, nodeCount));
                    }
                    reader.ReadEndElement();
                    return result;
                }

                string text = reader.ReadElementContentAsString();
                if (type == "string" || type == null) return text;
                if (type == "boolean")
                {
                    if (text == "true") return true;
                    if (text == "false") return false;
                    throw new InvalidDataException("Boolean value");
                }
                if (type == "number")
                {
                    decimal number;
                    if (!Decimal.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out number))
                        throw new InvalidDataException("Number value");
                    return number;
                }
                if (type == "null") return null;
                throw new InvalidDataException("JSON type");
            }

            private static byte[] WriteObject(Dictionary<string, object> value)
            {
                using (MemoryStream stream = new MemoryStream())
                {
                    using (XmlDictionaryWriter writer = JsonReaderWriterFactory.CreateJsonWriter(stream, new UTF8Encoding(false), false, false))
                    {
                        WriteJsonValue(writer, "root", value);
                        writer.Flush();
                    }
                    return stream.ToArray();
                }
            }

            private static void WriteJsonValue(XmlDictionaryWriter writer, string name, object value)
            {
                writer.WriteStartElement(name);
                IDictionary<string, object> objectValue = value as IDictionary<string, object>;
                IList<object> arrayValue = value as IList<object>;
                if (objectValue != null)
                {
                    writer.WriteAttributeString("type", "object");
                    foreach (KeyValuePair<string, object> pair in objectValue) WriteJsonValue(writer, pair.Key, pair.Value);
                }
                else if (arrayValue != null)
                {
                    writer.WriteAttributeString("type", "array");
                    foreach (object item in arrayValue) WriteJsonValue(writer, "item", item);
                }
                else if (value == null)
                {
                    writer.WriteAttributeString("type", "null");
                }
                else if (value is string)
                {
                    writer.WriteAttributeString("type", "string");
                    writer.WriteString((string)value);
                }
                else if (value is bool)
                {
                    writer.WriteAttributeString("type", "boolean");
                    writer.WriteString(((bool)value) ? "true" : "false");
                }
                else if (value is int || value is long || value is uint || value is ulong || value is decimal)
                {
                    writer.WriteAttributeString("type", "number");
                    writer.WriteString(Convert.ToString(value, CultureInfo.InvariantCulture));
                }
                else
                {
                    throw new InvalidDataException("Unsupported JSON value");
                }
                writer.WriteEndElement();
            }

            private static Dictionary<string, object> Object(params object[] keyValues)
            {
                if (keyValues.Length % 2 != 0) throw new ArgumentException("Key/value pair expected");
                Dictionary<string, object> result = new Dictionary<string, object>(StringComparer.Ordinal);
                for (int i = 0; i < keyValues.Length; i += 2) result.Add((string)keyValues[i], keyValues[i + 1]);
                return result;
            }

            private static void RequireExactKeys(Dictionary<string, object> value, params string[] keys)
            {
                if (value == null || value.Count != keys.Length) throw new ProtocolException("INVALID_ARGUMENT");
                HashSet<string> allowed = new HashSet<string>(keys, StringComparer.Ordinal);
                foreach (string key in value.Keys) if (!allowed.Contains(key)) throw new ProtocolException("INVALID_ARGUMENT");
            }

            private static string StringValue(Dictionary<string, object> value, string key, bool required)
            {
                object item;
                if (!value.TryGetValue(key, out item))
                {
                    if (required) throw new ProtocolException("INVALID_ARGUMENT");
                    return null;
                }
                string result = item as string;
                if (result == null && required) throw new ProtocolException("INVALID_ARGUMENT");
                return result;
            }

            private static int IntegerValue(Dictionary<string, object> value, string key)
            {
                object item;
                if (!value.TryGetValue(key, out item) || !(item is decimal)) throw new ProtocolException("INVALID_ARGUMENT");
                decimal number = (decimal)item;
                if (number != Decimal.Truncate(number) || number < Int32.MinValue || number > Int32.MaxValue)
                    throw new ProtocolException("INVALID_ARGUMENT");
                return (int)number;
            }

            private static List<string> StringArray(Dictionary<string, object> value, string key, int maxCount, int maxLength)
            {
                object item;
                if (!value.TryGetValue(key, out item)) throw new ProtocolException("INVALID_ARGUMENT");
                List<object> source = item as List<object>;
                if (source == null || source.Count > maxCount) throw new ProtocolException("INVALID_ARGUMENT");
                List<string> result = new List<string>();
                foreach (object entry in source)
                {
                    string text = entry as string;
                    if (text == null || text.Length > maxLength || text.IndexOf('\0') >= 0) throw new ProtocolException("INVALID_ARGUMENT");
                    result.Add(text);
                }
                return result;
            }

            private static Dictionary<string, object> ObjectValue(Dictionary<string, object> parent, string key)
            {
                object item;
                if (!parent.TryGetValue(key, out item)) throw new ProtocolException("INVALID_ARGUMENT");
                Dictionary<string, object> result = item as Dictionary<string, object>;
                if (result == null) throw new ProtocolException("INVALID_ARGUMENT");
                return result;
            }

            private static bool IsHexToken(string value)
            {
                if (value == null || value.Length != 64) return false;
                foreach (char ch in value) if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'))) return false;
                return true;
            }

            private void Cleanup()
            {
                if (released && jobHandle == IntPtr.Zero && rootProcessHandle == IntPtr.Zero) return;
                released = true;
                try { if (discoveryCancellation != null) discoveryCancellation.Cancel(); } catch { }
                List<Binding> closingBindings;
                lock (stateLock)
                {
                    RemoveAllCandidates();
                    closingBindings = new List<Binding>(bindings.Values);
                    bindings.Clear();
                    committedBinding = null;
                    activeBindNonce = null;
                    foreach (Binding binding in closingBindings)
                    {
                        if (binding.ExpiryTimer != null) { binding.ExpiryTimer.Dispose(); binding.ExpiryTimer = null; }
                    }
                }
                foreach (Binding binding in closingBindings)
                {
                    if (binding.CancelWaitEvent != IntPtr.Zero) Native.SetEvent(binding.CancelWaitEvent);
                    bool waitStopped = binding.WaitThread == null || !binding.WaitThread.IsAlive || binding.WaitThread.Join(1000);
                    if (waitStopped)
                    {
                        if (binding.Candidate != null) binding.Candidate.Dispose();
                        if (binding.CancelWaitEvent != IntPtr.Zero) Native.CloseHandle(binding.CancelWaitEvent);
                    }
                }
                if (rootProcessHandle != IntPtr.Zero) { Native.CloseHandle(rootProcessHandle); rootProcessHandle = IntPtr.Zero; }
                if (jobHandle != IntPtr.Zero) { Native.CloseHandle(jobHandle); jobHandle = IntPtr.Zero; }
            }

            private bool TryOpenCandidate(int pid, bool fromJob, out Candidate candidate, out bool alive)
            {
                candidate = null;
                alive = true;
                IntPtr handle = Native.OpenProcess(ProcessQueryLimitedInformation | ProcessSynchronize, false, (uint)pid);
                if (handle == IntPtr.Zero)
                {
                    int error = Marshal.GetLastWin32Error();
                    alive = error != 87 && error != 1168;
                    return false;
                }
                if (Native.WaitForSingleObject(handle, 0) != WaitTimeout)
                {
                    Native.CloseHandle(handle);
                    alive = false;
                    return false;
                }
                ProcessIdentity identity = ReadIdentity(handle, pid);
                if (identity == null || identity.ImageIdentity == null)
                {
                    Native.CloseHandle(handle);
                    return false;
                }
                identity.InAnyJob = IsProcessInJob(handle, IntPtr.Zero);
                identity.IsInJob = jobHandle != IntPtr.Zero && IsProcessInJob(handle, jobHandle);
                int sessionId;
                if (Native.ProcessIdToSessionId((uint)pid, out sessionId)) identity.SessionId = sessionId;
                identity.UserSid = ReadProcessUserSid(handle);
                if (String.IsNullOrEmpty(identity.UserSid))
                {
                    Native.CloseHandle(handle);
                    return false;
                }
                candidate = new Candidate();
                candidate.ProcessHandle = handle;
                candidate.Identity = identity;
                candidate.FromJobSnapshot = fromJob;
                return true;
            }

            private static ProcessIdentity ReadIdentity(IntPtr processHandle, int pid)
            {
                FILETIME creation, exit, kernel, user;
                if (!Native.GetProcessTimes(processHandle, out creation, out exit, out kernel, out user)) return null;
                string imagePath = QueryImagePath(processHandle);
                if (String.IsNullOrEmpty(imagePath)) return null;
                ProcessIdentity identity = new ProcessIdentity();
                identity.Pid = pid;
                identity.CreationTime = ToUInt64(creation);
                identity.ImagePath = imagePath;
                identity.DisplayName = Path.GetFileName(imagePath);
                identity.ImageIdentity = TryGetImageIdentity(imagePath);
                identity.InstanceKey = identity.Pid.ToString(CultureInfo.InvariantCulture) + ":" +
                    identity.CreationTime.ToString(CultureInfo.InvariantCulture) + ":" +
                    (identity.ImageIdentity == null ? imagePath : identity.ImageIdentity.Key);
                return identity;
            }

            private static string QueryImagePath(IntPtr processHandle)
            {
                StringBuilder path = new StringBuilder(32768);
                uint length = (uint)path.Capacity;
                if (!Native.QueryFullProcessImageName(processHandle, 0, path, ref length) || length == 0 || length >= path.Capacity) return null;
                return path.ToString();
            }

            private static ImageIdentity TryGetImageIdentity(string path)
            {
                if (String.IsNullOrEmpty(path) || path.IndexOf('\0') >= 0) return null;
                string fullPath;
                try { fullPath = Path.GetFullPath(path); }
                catch { return null; }
                if (!Path.IsPathRooted(fullPath) || fullPath.Length > 32760) return null;
                IntPtr file = Native.CreateFile(fullPath, FileReadAttributes,
                    FileShareRead | FileShareWrite | FileShareDelete, IntPtr.Zero, OpenExisting, 0, IntPtr.Zero);
                if (file == new IntPtr(-1)) return null;
                try
                {
                    BY_HANDLE_FILE_INFORMATION info;
                    if (!Native.GetFileInformationByHandle(file, out info)) return null;
                    return new ImageIdentity(info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow, fullPath);
                }
                finally { Native.CloseHandle(file); }
            }

            private static bool SameImage(ImageIdentity expected, ImageIdentity actual)
            {
                return expected != null && actual != null && expected.Equals(actual);
            }

            private static bool SameIdentity(ProcessIdentity left, ProcessIdentity right)
            {
                return left != null && right != null && left.Pid == right.Pid && left.CreationTime == right.CreationTime &&
                    SameImage(left.ImageIdentity, right.ImageIdentity) &&
                    String.Equals(left.UserSid, right.UserSid, StringComparison.OrdinalIgnoreCase) &&
                    left.SessionId == right.SessionId;
            }

            private static bool IsProcessInJob(IntPtr processHandle, IntPtr job)
            {
                bool result;
                return Native.IsProcessInJob(processHandle, job, out result) && result;
            }

            private static string ReadProcessUserSid(IntPtr process)
            {
                IntPtr token;
                if (!Native.OpenProcessToken(process, TokenQuery, out token)) return null;
                try { return ReadTokenSid(token); }
                finally { Native.CloseHandle(token); }
            }

            private static string CurrentUserSid()
            {
                IntPtr token;
                if (!Native.OpenProcessToken(Native.GetCurrentProcess(), TokenQuery, out token)) return null;
                try { return ReadTokenSid(token); }
                finally { Native.CloseHandle(token); }
            }

            private static string ReadTokenSid(IntPtr token)
            {
                int required = 0;
                Native.GetTokenInformation(token, 1, IntPtr.Zero, 0, out required);
                if (required <= 0 || required > 65536) return null;
                IntPtr buffer = Marshal.AllocHGlobal(required);
                try
                {
                    if (!Native.GetTokenInformation(token, 1, buffer, required, out required)) return null;
                    IntPtr sid = Marshal.ReadIntPtr(buffer);
                    IntPtr stringSid;
                    if (!Native.ConvertSidToStringSid(sid, out stringSid)) return null;
                    try { return Marshal.PtrToStringUni(stringSid); }
                    finally { Native.LocalFree(stringSid); }
                }
                finally { Marshal.FreeHGlobal(buffer); }
            }

            private static int CurrentSessionId()
            {
                int session;
                if (!Native.ProcessIdToSessionId(Native.GetCurrentProcessId(), out session)) return -1;
                return session;
            }

            private static int ReadParentPid()
            {
                IntPtr snapshot = Native.CreateToolhelp32Snapshot(Th32csSnapProcess, 0);
                if (snapshot == new IntPtr(-1)) return -1;
                try
                {
                    PROCESSENTRY32 entry = new PROCESSENTRY32();
                    entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
                    if (!Native.Process32First(snapshot, ref entry)) return -1;
                    int current = unchecked((int)Native.GetCurrentProcessId());
                    do
                    {
                        if ((int)entry.th32ProcessID == current) return unchecked((int)entry.th32ParentProcessID);
                    } while (Native.Process32Next(snapshot, ref entry));
                    return -1;
                }
                finally { Native.CloseHandle(snapshot); }
            }

            private static Dictionary<string, object> CandidateProjection(Candidate candidate, string key)
            {
                return Object("candidateKey", key,
                    "pid", candidate.Identity.Pid,
                    "displayName", candidate.Identity.DisplayName,
                    "imagePath", candidate.Identity.ImagePath,
                    "windowTitle", candidate.Title,
                    "startedAt", candidate.Identity.CreationTime.ToString(CultureInfo.InvariantCulture));
            }

            private static Dictionary<string, object> IdentityProjection(ProcessIdentity identity)
            {
                return Object("pid", identity.Pid,
                    "creationTime", identity.CreationTime.ToString(CultureInfo.InvariantCulture),
                    "imagePath", identity.ImagePath,
                    "userSid", Bound(identity.UserSid, 184),
                    "sessionId", identity.SessionId,
                    "inJob", identity.IsInJob);
            }

            private static string Bound(string value, int max)
            {
                if (value == null) return null;
                return value.Length <= max ? value : value.Substring(0, max);
            }

            private static ulong ToUInt64(FILETIME value)
            {
                return ((ulong)value.dwHighDateTime << 32) | value.dwLowDateTime;
            }

            private static long ElapsedMilliseconds(long start, long end)
            {
                if (start <= 0 || end <= start) return 0;
                return (long)(((double)(end - start) * 1000.0) / Stopwatch.Frequency);
            }

            private static int ElapsedSecondsAt(long originTicks, long endTicks)
            {
                if (originTicks <= 0 || endTicks <= originTicks) return 0;
                long elapsed = endTicks - originTicks;
                double seconds = (double)elapsed / Stopwatch.Frequency;
                return seconds >= Int32.MaxValue ? Int32.MaxValue : (int)Math.Floor(seconds);
            }

        }

        private sealed class Candidate : IDisposable
        {
            public string Key;
            public ProcessIdentity Identity;
            public IntPtr ProcessHandle;
            public IntPtr TerminateHandle;
            public IntPtr CancelWaitEvent;
            public string Title;
            public long ExpiresAtTicks;
            public Timer ExpiryTimer;
            public bool FromJobSnapshot;
            public bool IsAutoCandidate;
            public bool IsDisposed;

            public void Dispose()
            {
                if (IsDisposed) return;
                IsDisposed = true;
                if (ExpiryTimer != null) { ExpiryTimer.Dispose(); ExpiryTimer = null; }
                if (TerminateHandle != IntPtr.Zero) { Native.CloseHandle(TerminateHandle); TerminateHandle = IntPtr.Zero; }
                if (ProcessHandle != IntPtr.Zero) { Native.CloseHandle(ProcessHandle); ProcessHandle = IntPtr.Zero; }
            }
        }

        private sealed class Binding
        {
            public string Nonce;
            public Candidate Candidate;
            public long CreatedAtTicks;
            public long OriginTicks;
            public long ExitTicks;
            public int ExitElapsedSeconds;
            public ulong ConfirmedAtFileTime;
            public bool Committed;
            public bool ExitSent;
            public IntPtr CancelWaitEvent;
            public Thread WaitThread;
            public Timer ExpiryTimer;
        }

        private sealed class ProcessIdentity
        {
            public int Pid;
            public ulong CreationTime;
            public string ImagePath;
            public string DisplayName;
            public string UserSid;
            public int SessionId;
            public bool IsInJob;
            public bool InAnyJob;
            public ImageIdentity ImageIdentity;
            public string InstanceKey;
        }

        private sealed class ImageIdentity : IEquatable<ImageIdentity>
        {
            private readonly uint volume;
            private readonly uint indexHigh;
            private readonly uint indexLow;
            private readonly string normalizedPath;
            public readonly string Key;

            public ImageIdentity(uint volume, uint indexHigh, uint indexLow, string normalizedPath)
            {
                this.volume = volume;
                this.indexHigh = indexHigh;
                this.indexLow = indexLow;
                this.normalizedPath = normalizedPath;
                Key = volume.ToString("X8", CultureInfo.InvariantCulture) + ":" +
                    indexHigh.ToString("X8", CultureInfo.InvariantCulture) + ":" + indexLow.ToString("X8", CultureInfo.InvariantCulture) + ":" + normalizedPath;
            }

            public bool Equals(ImageIdentity other)
            {
                return other != null && volume == other.volume && indexHigh == other.indexHigh && indexLow == other.indexLow &&
                    String.Equals(normalizedPath, other.normalizedPath, StringComparison.Ordinal);
            }

            public override bool Equals(object obj) { return Equals(obj as ImageIdentity); }
            public override int GetHashCode() { return unchecked((int)(volume ^ indexHigh ^ indexLow)); }
        }

        private sealed class EnumWindowsState
        {
            public Dictionary<int, string> Titles;
            public Stopwatch Timer;
            public long Deadline;
        }

        private sealed class ProtocolException : Exception
        {
            public readonly string Code;
            public ProtocolException(string code) { Code = code; }
        }

        private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

        private static class Native
        {
            [DllImport("kernel32.dll", EntryPoint = "CreateJobObjectW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool SetHandleInformation(IntPtr hObject, uint dwMask, uint dwFlags);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool InitializeProcThreadAttributeList(IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool UpdateProcThreadAttribute(IntPtr lpAttributeList, uint dwFlags, IntPtr attribute,
                IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

            [DllImport("kernel32.dll", EntryPoint = "CreateProcessW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern bool CreateProcess(string lpApplicationName, StringBuilder lpCommandLine,
                IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags,
                IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFOEX lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

            [DllImport("kernel32.dll", EntryPoint = "CreateProcessW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern bool CreateProcess(string lpApplicationName, StringBuilder lpCommandLine,
                IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags,
                IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool GetProcessTimes(IntPtr hProcess, out FILETIME lpCreationTime, out FILETIME lpExitTime,
                out FILETIME lpKernelTime, out FILETIME lpUserTime);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool QueryInformationJobObject(IntPtr hJob, uint jobObjectInformationClass,
                byte[] lpJobObjectInformation, uint cbJobObjectInformationLength, out uint lpReturnLength);

            [DllImport("advapi32.dll", SetLastError = true)]
            internal static extern bool OpenProcessToken(IntPtr processHandle, uint desiredAccess, out IntPtr tokenHandle);

            [DllImport("advapi32.dll", SetLastError = true)]
            internal static extern bool GetTokenInformation(IntPtr tokenHandle, int tokenInformationClass,
                IntPtr tokenInformation, int tokenInformationLength, out int returnLength);

            [DllImport("advapi32.dll", EntryPoint = "ConvertSidToStringSidW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr stringSid);

            [DllImport("kernel32.dll")]
            internal static extern IntPtr LocalFree(IntPtr hMem);

            [DllImport("kernel32.dll", EntryPoint = "OpenProcess", SetLastError = true)]
            internal static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

            [DllImport("kernel32.dll", EntryPoint = "QueryFullProcessImageNameW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern bool QueryFullProcessImageName(IntPtr hProcess, uint dwFlags, StringBuilder lpExeName, ref uint lpdwSize);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool IsProcessInJob(IntPtr processHandle, IntPtr jobHandle, out bool result);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern uint WaitForMultipleObjects(uint nCount, IntPtr[] lpHandles, bool bWaitAll, uint dwMilliseconds);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool GetExitCodeProcess(IntPtr hProcess, out int lpExitCode);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool CloseHandle(IntPtr hObject);

            [DllImport("kernel32.dll", EntryPoint = "CreateFileW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern IntPtr CreateFile(string lpFileName, uint dwDesiredAccess, uint dwShareMode,
                IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool GetFileInformationByHandle(IntPtr hFile, out BY_HANDLE_FILE_INFORMATION lpFileInformation);

            [DllImport("kernel32.dll", EntryPoint = "CreateToolhelp32Snapshot", SetLastError = true)]
            internal static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

            [DllImport("kernel32.dll", EntryPoint = "Process32FirstW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern bool Process32First(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

            [DllImport("kernel32.dll", EntryPoint = "Process32NextW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern bool Process32Next(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool ProcessIdToSessionId(uint dwProcessId, out int pSessionId);

            [DllImport("kernel32.dll")]
            internal static extern uint GetCurrentProcessId();

            [DllImport("kernel32.dll")]
            internal static extern IntPtr GetCurrentProcess();

            [DllImport("kernel32.dll", EntryPoint = "GetSystemTimeAsFileTime")]
            internal static extern void GetSystemTimeAsFileTime(out FILETIME lpSystemTimeAsFileTime);

            [DllImport("user32.dll", SetLastError = true)]
            internal static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

            [DllImport("user32.dll")]
            internal static extern bool IsWindowVisible(IntPtr hWnd);

            [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId", SetLastError = true)]
            internal static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

            [DllImport("user32.dll", EntryPoint = "GetWindowTextLengthW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern int GetWindowTextLength(IntPtr hWnd);

            [DllImport("user32.dll", EntryPoint = "GetWindowTextW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

            [DllImport("user32.dll", SetLastError = true)]
            internal static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

            [DllImport("kernel32.dll", EntryPoint = "CreateEventW", CharSet = CharSet.Unicode, SetLastError = true)]
            internal static extern IntPtr CreateEvent(IntPtr lpEventAttributes, bool bManualReset, bool bInitialState, string lpName);

            [DllImport("kernel32.dll", SetLastError = true)]
            internal static extern bool SetEvent(IntPtr hEvent);
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct FILETIME
        {
            public uint dwLowDateTime;
            public uint dwHighDateTime;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFO
        {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX;
            public int dwY;
            public int dwXSize;
            public int dwYSize;
            public int dwXCountChars;
            public int dwYCountChars;
            public int dwFillAttribute;
            public int dwFlags;
            public short wShowWindow;
            public short cbReserved2;
            public IntPtr lpReserved2;
            public IntPtr hStdInput;
            public IntPtr hStdOutput;
            public IntPtr hStdError;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFOEX
        {
            public STARTUPINFO StartupInfo;
            public IntPtr lpAttributeList;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION
        {
            public IntPtr hProcess;
            public IntPtr hThread;
            public uint dwProcessId;
            public uint dwThreadId;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct BY_HANDLE_FILE_INFORMATION
        {
            public uint dwFileAttributes;
            public FILETIME ftCreationTime;
            public FILETIME ftLastAccessTime;
            public FILETIME ftLastWriteTime;
            public uint dwVolumeSerialNumber;
            public uint nFileSizeHigh;
            public uint nFileSizeLow;
            public uint nNumberOfLinks;
            public uint nFileIndexHigh;
            public uint nFileIndexLow;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct PROCESSENTRY32
        {
            public uint dwSize;
            public uint cntUsage;
            public uint th32ProcessID;
            public IntPtr th32DefaultHeapID;
            public uint th32ModuleID;
            public uint cntThreads;
            public uint th32ParentProcessID;
            public int pcPriClassBase;
            public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
            public string szExeFile;
        }
    }
}
