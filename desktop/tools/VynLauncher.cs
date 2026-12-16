using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class VynLauncher
{
    private static int Main()
    {
        try
        {
            string directory = AppDomain.CurrentDomain.BaseDirectory;
            string profile = Path.Combine(directory, "WebView2");
            Directory.CreateDirectory(profile);
            var app = new ProcessStartInfo(Path.Combine(directory, "vyn-agent.exe"));
            app.WorkingDirectory = directory;
            app.UseShellExecute = false;
            app.EnvironmentVariables["VYN_WEBVIEW_DATA_DIR"] = profile;
            using (Process process = Process.Start(app))
            {
                if (process == null)
                    throw new InvalidOperationException("Windows did not start Vyn Agent.");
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
