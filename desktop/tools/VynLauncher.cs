using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using System.Threading;
using System.Runtime.InteropServices;

internal static class VynLauncher
{
    [DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr handle, int command);
    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr handle);
    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr handle);

    private static bool ActivateExisting(string executable)
    {
        using (Process self = Process.GetCurrentProcess())
        foreach (Process other in Process.GetProcessesByName("vyn-agent"))
        using (other)
        {
            try
            {
                if (other.SessionId != self.SessionId ||
                    !String.Equals(other.MainModule.FileName, executable, StringComparison.OrdinalIgnoreCase))
                    continue;
                IntPtr window = other.MainWindowHandle;
                if (window == IntPtr.Zero)
                {
                    if (!other.HasExited)
                        MessageBox.Show("Vyn Agent is already starting. If it stays unresponsive, close it in Task Manager before reopening.", "Vyn Agent");
                    return !other.HasExited;
                }
                if (IsIconic(window)) ShowWindowAsync(window, 9);
                SetForegroundWindow(window);
                return true;
            }
            catch (InvalidOperationException) { /* Process exited during inspection. */ }
            catch (System.ComponentModel.Win32Exception) { /* Inaccessible process. */ }
        }
        return false;
    }

    private static int Main()
    {
        bool first;
        using (var launch = new Mutex(false, @"Local\VynAgent.Launcher", out first))
        {
            if (!first) return 0;
            return StartApplication();
        }
    }

    private static int StartApplication()
    {
        try
        {
            string directory = AppDomain.CurrentDomain.BaseDirectory;
            string executable = Path.Combine(directory, "vyn-agent.exe");
            if (ActivateExisting(executable)) return 0;
            string profile = Path.Combine(directory, "WebView2");
            try
            {
                Directory.CreateDirectory(profile);
                using (var probe = new FileStream(Path.Combine(profile, Path.GetRandomFileName()),
                    FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) {}
            }
            catch (UnauthorizedAccessException)
            {
                profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Vyn Agent", "WebView2");
                Directory.CreateDirectory(profile);
            }
            var app = new ProcessStartInfo(executable);
            if (!File.Exists(app.FileName))
                throw new FileNotFoundException("Vyn Agent is missing. Run the MSI again to repair the installation.");
            app.WorkingDirectory = directory;
            app.UseShellExecute = false;
            app.EnvironmentVariables["VYN_WEBVIEW_DATA_DIR"] = profile;
            using (Process process = Process.Start(app))
            {
                if (process == null)
                    throw new InvalidOperationException("Windows did not start Vyn Agent.");
                if (process.WaitForExit(1800) && process.ExitCode != 0)
                    throw new InvalidOperationException("Vyn Agent stopped during startup (code " + process.ExitCode +
                        "). Check Microsoft Edge WebView2 Runtime, then run setup again to repair Vyn Agent.");
            }
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "Vyn Agent", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
