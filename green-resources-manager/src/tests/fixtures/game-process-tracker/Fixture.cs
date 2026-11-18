using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;

namespace GrmGameProcessTrackerFixture
{
    internal static class Fixture
    {
        private const int MaxDelayMilliseconds = 600000;

        private static int Main(string[] args)
        {
            try
            {
                if (args.Length > 0 && String.Equals(args[0], "--tracker-fixture-child", StringComparison.Ordinal))
                    return RunTarget(args);
                return RunRoot(args);
            }
            catch
            {
                return 87;
            }
        }

        private static int RunRoot(string[] args)
        {
            int delayMilliseconds;
            int targetLifetimeMilliseconds;
            string targetImagePath;
            string reportPath;
            if (!TryReadOptions(args, out delayMilliseconds, out targetLifetimeMilliseconds, out targetImagePath, out reportPath)) return 2;
            if (!HasFlag(args, "--root-spawn-child") || !IsOwnedReportPath(reportPath)) return 2;

            if (delayMilliseconds > 0) Thread.Sleep(delayMilliseconds);

            string executablePath = Assembly.GetExecutingAssembly().Location;
            if (String.IsNullOrEmpty(executablePath) || !Path.IsPathRooted(executablePath))
            {
                using (Process current = Process.GetCurrentProcess())
                {
                    if (current.MainModule == null) return 3;
                    executablePath = current.MainModule.FileName;
                }
            }
            string targetExecutablePath = targetImagePath ?? executablePath;
            if (!IsOwnedTargetExecutable(targetExecutablePath, executablePath)) return 3;

            ProcessStartInfo start = new ProcessStartInfo();
            start.FileName = targetExecutablePath;
            start.WorkingDirectory = Environment.CurrentDirectory;
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            List<string> childArguments = new List<string>();
            childArguments.Add("--tracker-fixture-child");
            childArguments.Add("--target-auto-exit-ms");
            childArguments.Add(targetLifetimeMilliseconds.ToString(System.Globalization.CultureInfo.InvariantCulture));
            childArguments.Add("--report-path");
            childArguments.Add(reportPath);
            start.Arguments = BuildCommandLine(childArguments);

            Process child = Process.Start(start);
            if (child == null) return 4;
            int childPid = child.Id;
            child.Dispose();

            AppendReport(reportPath, "root", args, childPid);
            return 0;
        }

        private static int RunTarget(string[] args)
        {
            int delayMilliseconds;
            int lifetimeMilliseconds;
            string targetImagePath;
            string reportPath;
            if (!TryReadOptions(args, out delayMilliseconds, out lifetimeMilliseconds, out targetImagePath, out reportPath) ||
                targetImagePath != null ||
                !IsOwnedReportPath(reportPath)) return 2;

            AppendReport(reportPath, "target", args, 0);
            if (lifetimeMilliseconds > 0) Thread.Sleep(lifetimeMilliseconds);
            AppendReport(reportPath, "target-exit", args, 0);
            return 0;
        }

        private static bool TryReadOptions(string[] args, out int delayMilliseconds,
            out int targetLifetimeMilliseconds, out string targetImagePath, out string reportPath)
        {
            delayMilliseconds = 0;
            targetLifetimeMilliseconds = 0;
            targetImagePath = null;
            reportPath = null;
            bool delaySeen = false;
            bool lifetimeSeen = false;
            bool targetImageSeen = false;
            bool reportSeen = false;

            for (int i = 0; i < args.Length; i++)
            {
                string name = args[i];
                if (name == "--delay-ms")
                {
                    if (delaySeen || i + 1 >= args.Length || !TryParseMilliseconds(args[++i], out delayMilliseconds)) return false;
                    delaySeen = true;
                }
                else if (name == "--target-auto-exit-ms")
                {
                    if (lifetimeSeen || i + 1 >= args.Length || !TryParseMilliseconds(args[++i], out targetLifetimeMilliseconds)) return false;
                    lifetimeSeen = true;
                }
                else if (name == "--target-image-path")
                {
                    if (targetImageSeen || i + 1 >= args.Length || String.IsNullOrWhiteSpace(args[i + 1]) || args[i + 1].IndexOf('\0') >= 0)
                        return false;
                    targetImagePath = args[++i];
                    targetImageSeen = true;
                }
                else if (name == "--report-path")
                {
                    if (reportSeen || i + 1 >= args.Length || String.IsNullOrEmpty(args[i + 1])) return false;
                    reportPath = args[++i];
                    reportSeen = true;
                }
            }
            return reportSeen;
        }

        private static bool IsOwnedTargetExecutable(string targetImagePath, string rootExecutablePath)
        {
            if (String.IsNullOrWhiteSpace(targetImagePath) || String.IsNullOrWhiteSpace(rootExecutablePath) ||
                targetImagePath.IndexOf('\0') >= 0 || !Path.IsPathRooted(targetImagePath)) return false;
            try
            {
                string fullTargetPath = Path.GetFullPath(targetImagePath);
                string fullRootPath = Path.GetFullPath(rootExecutablePath);
                return String.Equals(fullTargetPath, targetImagePath, StringComparison.OrdinalIgnoreCase) &&
                    String.Equals(Path.GetExtension(fullTargetPath), ".exe", StringComparison.OrdinalIgnoreCase) &&
                    String.Equals(Path.GetDirectoryName(fullTargetPath), Path.GetDirectoryName(fullRootPath), StringComparison.OrdinalIgnoreCase) &&
                    File.Exists(fullTargetPath);
            }
            catch { return false; }
        }

        private static bool TryParseMilliseconds(string value, out int result)
        {
            return Int32.TryParse(value, System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out result) && result >= 0 && result <= MaxDelayMilliseconds;
        }

        private static bool HasFlag(string[] args, string expected)
        {
            foreach (string value in args)
                if (String.Equals(value, expected, StringComparison.Ordinal)) return true;
            return false;
        }

        private static bool IsOwnedReportPath(string reportPath)
        {
            if (String.IsNullOrWhiteSpace(reportPath) || reportPath.IndexOf('\0') >= 0 || !Path.IsPathRooted(reportPath)) return false;
            try
            {
                string fullPath = Path.GetFullPath(reportPath);
                string directory = Path.GetDirectoryName(fullPath);
                return !String.IsNullOrEmpty(directory) && Directory.Exists(directory) &&
                    String.Equals(fullPath, reportPath, StringComparison.OrdinalIgnoreCase);
            }
            catch { return false; }
        }

        private static string BuildCommandLine(IList<string> args)
        {
            StringBuilder builder = new StringBuilder();
            for (int i = 0; i < args.Count; i++)
            {
                if (i > 0) builder.Append(' ');
                AppendQuotedArgument(builder, args[i]);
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
                if (ch == '\\')
                {
                    backslashes++;
                    continue;
                }
                if (ch == '"')
                {
                    builder.Append('\\', backslashes * 2 + 1);
                    builder.Append('"');
                    backslashes = 0;
                    continue;
                }
                if (backslashes > 0)
                {
                    builder.Append('\\', backslashes);
                    backslashes = 0;
                }
                builder.Append(ch);
            }
            if (backslashes > 0) builder.Append('\\', backslashes * 2);
            builder.Append('"');
        }

        private static void AppendReport(string reportPath, string role, string[] args, int childPid)
        {
            StringBuilder report = new StringBuilder();
            report.Append("role=").Append(role).Append('\n');
            report.Append("pid=").Append(Process.GetCurrentProcess().Id.ToString(System.Globalization.CultureInfo.InvariantCulture)).Append('\n');
            if (childPid > 0) report.Append("childPid=").Append(childPid.ToString(System.Globalization.CultureInfo.InvariantCulture)).Append('\n');
            report.Append("cwd-base64=").Append(ToBase64(Environment.CurrentDirectory)).Append('\n');
            report.Append("argv-count=").Append(args.Length.ToString(System.Globalization.CultureInfo.InvariantCulture)).Append('\n');
            for (int i = 0; i < args.Length; i++)
            {
                report.Append("argv-").Append(i.ToString(System.Globalization.CultureInfo.InvariantCulture)).Append("-base64=")
                    .Append(ToBase64(args[i])).Append('\n');
            }
            report.Append("--end-fixture-record--\n");

            byte[] bytes = new UTF8Encoding(false).GetBytes(report.ToString());
            using (FileStream stream = new FileStream(reportPath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite))
            {
                stream.Write(bytes, 0, bytes.Length);
                stream.Flush();
            }
        }

        private static string ToBase64(string value)
        {
            return Convert.ToBase64String(Encoding.UTF8.GetBytes(value));
        }
    }
}
