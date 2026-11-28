using System;
using System.Runtime.InteropServices;

public class Win
{
    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr h, out RECT r);

    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr h);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr h);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);

    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint a, uint b, bool c);

    [DllImport("kernel32.dll")]
    public static extern uint GetCurrentThreadId();

    // SetForegroundWindow is refused when the caller is not the foreground
    // process, so synthetic clicks would land on whatever window is in front.
    // Attach to the foreground thread first to be allowed to take the focus.
    public static bool ForceForeground(IntPtr h)
    {
        IntPtr fg = GetForegroundWindow();
        uint fgThread = GetWindowThreadProcessId(fg, IntPtr.Zero);
        uint cur = GetCurrentThreadId();
        AttachThreadInput(cur, fgThread, true);
        BringWindowToTop(h);
        bool ok = SetForegroundWindow(h);
        AttachThreadInput(cur, fgThread, false);
        return ok;
    }

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr h, int n);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);

    public const uint LEFTDOWN = 0x0002;
    public const uint LEFTUP = 0x0004;

    // NOTE: mouse_event(MOVE) without MOUSEEVENTF_ABSOLUTE is a *relative* move;
    // passing (0,0) here sent the cursor to the screen origin, so the click never
    // reached the control. SetCursorPos already raises WM_MOUSEMOVE for hover.
    public static void MoveTo(int x, int y)
    {
        SetCursorPos(x, y);
    }

    public static void Click(int x, int y)
    {
        SetCursorPos(x, y);
        System.Threading.Thread.Sleep(120);
        mouse_event(LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(60);
        mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
    }

    // Hover first, then press: Chromium hit-tests on the hover target, so a
    // bare SetCursorPos + click can miss. Step away first so the move into the
    // control is a real move (SetCursorPos to the same spot raises no move).
    // The step-away point is clamped inside the window: stepping outside can
    // land on the taskbar and swallow the click.
    public static void ClickHover(int x, int y)
    {
        int sx = x - 40;
        int sy = y + 40;
        if (sx < StepMinX) sx = StepMinX;
        if (sy > StepMaxY) sy = StepMaxY;
        SetCursorPos(sx, sy);
        System.Threading.Thread.Sleep(90);
        SetCursorPos(x, y);
        System.Threading.Thread.Sleep(450);
        mouse_event(LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(90);
        mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(150);
    }

    public static int StepMinX = 0;
    public static int StepMaxY = 2000;

    // ลากเมาส์ (กด → ค่อยๆ เลื่อน → ปล่อย) ใช้ทดสอบ splitter ที่ปรับขนาด
    public static void Drag(int x1, int y1, int x2, int y2)
    {
        SetCursorPos(x1, y1);
        System.Threading.Thread.Sleep(250);
        mouse_event(LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(140);
        int steps = 14;
        for (int i = 1; i <= steps; i++)
        {
            SetCursorPos(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps);
            System.Threading.Thread.Sleep(28);
        }
        System.Threading.Thread.Sleep(140);
        mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(200);
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int L;
        public int T;
        public int R;
        public int B;
    }
}
