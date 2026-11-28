# LingoLearn Lens - persistent selection watcher.
#
# Installs low-level mouse (WH_MOUSE_LL) and keyboard (WH_KEYBOARD_LL) hooks
# and supports ANY 1-, 2-, or 3-key user-selected hotkey in BOTH directions:
#   - Hotkey + Select text  (hold hotkey while dragging / double- / triple-clicking)
#   - Select text + Hotkey  (select text first, then press/tap the hotkey)
#   - Trigger mode configurable via TRIGGER:<both|hold|after> (default: both)
#
# On trigger, a dedicated worker thread performs an invisible capture using
# SendInput + lock-free GetClipboardSequenceNumber() polling, restores the
# clipboard, and emits ONE base64 line: {"ok":true,"text":...,"x":..,"y":..}.
# Nothing about the text is ever stored.
#
# Commands come from stdin (one per line):
#   CAPTURE              -> capture at the current cursor (global shortcut path)
#   PING                 -> emit {"pong":true,"x":..,"y":..,"mod":...,"trigger":...}
#   POS                  -> emit {"pos":true,"x":..,"y":..}
#   CLIPTEST             -> clipboard write/read self-test, restores clipboard
#   AUTO:1/0             -> enable/disable automatic trigger capture (starts 0)
#   MOD:<keys>           -> set 1-3 key trigger (e.g. ctrl, alt+q, ctrl+shift+a, f2, none)
#   TRIGGER:<mode>       -> set trigger direction: both, hold, or after (default: both)
#   WATCH:1/0            -> report mouse-down positions (popup dismiss)
#   HOSTPID:<pid>        -> skip gestures that start inside the host app's windows
#   QUIT                 -> exit

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}

$csharp = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class LLWatch
{
    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL = 14;
    private const uint WM_APP_REHOOK = 0x8001;
    private const int WM_MOUSEMOVE = 0x0200;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const int WM_LBUTTONUP = 0x0202;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;
    private const uint LLMHF_INJECTED = 0x00000001;
    private const uint LLKHF_INJECTED = 0x00000010;

    private const uint INPUT_KEYBOARD = 1;
    private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    private const uint KEYEVENTF_KEYUP = 0x0002;

    private const ushort VK_SHIFT = 0x10;
    private const ushort VK_CONTROL = 0x11;
    private const ushort VK_MENU = 0x12;
    private const ushort VK_LSHIFT = 0xA0;
    private const ushort VK_RSHIFT = 0xA1;
    private const ushort VK_LCONTROL = 0xA2;
    private const ushort VK_RCONTROL = 0xA3;
    private const ushort VK_LMENU = 0xA4;
    private const ushort VK_RMENU = 0xA5;
    private const ushort VK_LWIN = 0x5B;
    private const ushort VK_RWIN = 0x5C;
    private const ushort VK_C = 0x43;

    private const uint CF_UNICODETEXT = 13;
    private const uint GMEM_MOVEABLE = 0x0002;

    private const int MOD_NONE = 0;
    private const int MOD_CTRL = 1;
    private const int MOD_ALT = 2;
    private const int MOD_SHIFT = 4;
    private const int MOD_WIN = 8;

    private const int TRIG_BOTH = 0;
    private const int TRIG_HOLD = 1;
    private const int TRIG_AFTER = 2;

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct INPUTUNION
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT
    {
        public uint type;
        public INPUTUNION u;
    }

    private delegate IntPtr LowLevelHookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelHookProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);
    [DllImport("user32.dll")]
    private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
    [DllImport("user32.dll")]
    private static extern bool TranslateMessage(ref MSG lpMsg);
    [DllImport("user32.dll")]
    private static extern IntPtr DispatchMessage(ref MSG lpMsg);
    [DllImport("user32.dll")]
    private static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out POINT lpPoint);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll")]
    private static extern uint MapVirtualKey(uint uCode, uint uMapType);
    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")]
    private static extern uint GetDoubleClickTime();
    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")]
    private static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")]
    private static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll")]
    private static extern bool OpenClipboard(IntPtr hWndNewOwner);
    [DllImport("user32.dll")]
    private static extern bool CloseClipboard();
    [DllImport("user32.dll")]
    private static extern bool EmptyClipboard();
    [DllImport("user32.dll")]
    private static extern IntPtr GetClipboardData(uint format);
    [DllImport("user32.dll")]
    private static extern IntPtr SetClipboardData(uint format, IntPtr hMem);
    [DllImport("kernel32.dll")]
    private static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
    [DllImport("kernel32.dll")]
    private static extern IntPtr GlobalLock(IntPtr hMem);
    [DllImport("kernel32.dll")]
    private static extern bool GlobalUnlock(IntPtr hMem);
    [DllImport("kernel32.dll")]
    private static extern IntPtr GlobalFree(IntPtr hMem);

    private static IntPtr mouseHookId = IntPtr.Zero;
    private static IntPtr kbdHookId = IntPtr.Zero;
    private static uint hookThreadId = 0;
    private static LowLevelHookProc mouseProc;
    private static LowLevelHookProc kbdProc;
    private static volatile bool running = false;
    private static volatile bool autoMode = false;
    private static volatile bool watchClicks = false;
    private static volatile int hostPid = 0;

    // Hotkey definition: modifier bitmask + up to 3 extra VKs
    private static volatile int modMask = MOD_CTRL;
    private static volatile int extraVk1 = 0;
    private static volatile int extraVk2 = 0;
    private static volatile int extraVk3 = 0;
    private static volatile string modName = "ctrl";
    private static volatile int triggerMode = TRIG_BOTH;
    private static volatile string triggerName = "both";

    // Cached system double-click metrics
    private static uint cachedDblClickTime = 500;
    private static int cachedCxDoubleClk = 4;
    private static int cachedCyDoubleClk = 4;

    // Hook-thread-only mouse state
    private static int downX = 0;
    private static int downY = 0;
    private static bool downFlag = false;
    private static bool downWithMod = false;
    private static uint lastUpTick = 0;
    private static int lastUpX = 0;
    private static int lastUpY = 0;
    private static bool lastUpValid = false;
    private static int clickCount = 0;

    // Hook-thread-only "Select text + Hotkey" state
    private static bool hasRecentSelection = false;
    private static int recentSelTick = 0;
    private static int recentSelX = 0;
    private static int recentSelY = 0;
    private static bool hotkeyUsedForMouse = false;
    private static bool pendingModOnlyChord = false;
    private static bool otherKeyDuringChord = false;
    private static bool chordFiredOnDown = false;

    // Latest cursor position seen by the hook
    private static volatile int lastCursorX = 0;
    private static volatile int lastCursorY = 0;
    private static volatile bool hasCursor = false;

    // Latest-wins capture slot (zero-allocation trigger from hook thread)
    private static readonly object captureLock = new object();
    private static readonly AutoResetEvent captureSignal = new AutoResetEvent(false);
    private static bool hasCaptureReq = false;
    private static int reqStartX = 0, reqStartY = 0, reqEndX = 0, reqEndY = 0;
    private static bool reqCheckOwn = true;
    private static int captureGen = 0;

    // Non-blocking dismiss slot
    private static readonly object dismissLock = new object();
    private static readonly AutoResetEvent dismissSignal = new AutoResetEvent(false);
    private static bool hasDismissReq = false;
    private static int dismissX = 0, dismissY = 0;

    private static readonly object emitLock = new object();
    private static readonly object logLock = new object();
    private static string logPath;

    private static int ReadCaptureGen()
    {
        return Interlocked.CompareExchange(ref captureGen, 0, 0);
    }

    private static bool IsKeyDown(int vk)
    {
        return (GetAsyncKeyState(vk) & 0x8000) != 0;
    }

    private static bool IsCtrlVk(int vk) { return vk == VK_CONTROL || vk == VK_LCONTROL || vk == VK_RCONTROL; }
    private static bool IsAltVk(int vk) { return vk == VK_MENU || vk == VK_LMENU || vk == VK_RMENU; }
    private static bool IsShiftVk(int vk) { return vk == VK_SHIFT || vk == VK_LSHIFT || vk == VK_RSHIFT; }
    private static bool IsWinVk(int vk) { return vk == VK_LWIN || vk == VK_RWIN; }

    private static bool IsCtrlDown(int pressedVk)
    {
        return IsCtrlVk(pressedVk) || IsKeyDown(VK_CONTROL) || IsKeyDown(VK_LCONTROL) || IsKeyDown(VK_RCONTROL);
    }

    private static bool IsAltDown(int pressedVk)
    {
        return IsAltVk(pressedVk) || IsKeyDown(VK_MENU) || IsKeyDown(VK_LMENU) || IsKeyDown(VK_RMENU);
    }

    private static bool IsShiftDown(int pressedVk)
    {
        return IsShiftVk(pressedVk) || IsKeyDown(VK_SHIFT) || IsKeyDown(VK_LSHIFT) || IsKeyDown(VK_RSHIFT);
    }

    private static bool IsWinDown(int pressedVk)
    {
        return IsWinVk(pressedVk) || IsKeyDown(VK_LWIN) || IsKeyDown(VK_RWIN);
    }

    private static bool IsHotkeyNone()
    {
        return modMask == MOD_NONE && extraVk1 == 0 && extraVk2 == 0 && extraVk3 == 0;
    }

    private static bool IsHotkeySatisfied(int pressedVk)
    {
        int mask = modMask;
        int vk1 = extraVk1;
        int vk2 = extraVk2;
        int vk3 = extraVk3;
        if (mask == MOD_NONE && vk1 == 0 && vk2 == 0 && vk3 == 0) return true;
        if ((mask & MOD_CTRL) != 0 && !IsCtrlDown(pressedVk)) return false;
        if ((mask & MOD_ALT) != 0 && !IsAltDown(pressedVk)) return false;
        if ((mask & MOD_SHIFT) != 0 && !IsShiftDown(pressedVk)) return false;
        if ((mask & MOD_WIN) != 0 && !IsWinDown(pressedVk)) return false;
        if (vk1 != 0 && vk1 != pressedVk && !IsKeyDown(vk1)) return false;
        if (vk2 != 0 && vk2 != pressedVk && !IsKeyDown(vk2)) return false;
        if (vk3 != 0 && vk3 != pressedVk && !IsKeyDown(vk3)) return false;
        return true;
    }

    private static bool IsVkPartOfHotkey(int vk)
    {
        int mask = modMask;
        if ((mask & MOD_CTRL) != 0 && IsCtrlVk(vk)) return true;
        if ((mask & MOD_ALT) != 0 && IsAltVk(vk)) return true;
        if ((mask & MOD_SHIFT) != 0 && IsShiftVk(vk)) return true;
        if ((mask & MOD_WIN) != 0 && IsWinVk(vk)) return true;
        if (extraVk1 != 0 && vk == extraVk1) return true;
        if (extraVk2 != 0 && vk == extraVk2) return true;
        if (extraVk3 != 0 && vk == extraVk3) return true;
        return false;
    }

    private static bool IsFunctionKey(int vk)
    {
        return vk >= 0x70 && vk <= 0x87; // F1-F24
    }

    private static bool IsSingleModifierMask(int mask)
    {
        return mask != 0 && (mask & (mask - 1)) == 0;
    }

    private static int TokenToVk(string token)
    {
        if (string.IsNullOrEmpty(token)) return 0;
        if (token.Length == 1)
        {
            char ch = token[0];
            if (ch >= 'a' && ch <= 'z') return (int)char.ToUpperInvariant(ch);
            if (ch >= '0' && ch <= '9') return (int)ch;
        }
        if (token.StartsWith("vk:"))
        {
            int parsed;
            if (int.TryParse(token.Substring(3), out parsed) && parsed > 0 && parsed < 256) return parsed;
            return 0;
        }
        if (token.Length >= 2 && token[0] == 'f')
        {
            int fn;
            if (int.TryParse(token.Substring(1), out fn) && fn >= 1 && fn <= 24) return 0x6F + fn;
        }
        if (token.StartsWith("num") && token.Length == 4 && token[3] >= '0' && token[3] <= '9')
        {
            return 0x60 + (token[3] - '0');
        }
        switch (token)
        {
            case "space": return 0x20;
            case "tab": return 0x09;
            case "capslock": return 0x14;
            case "enter": return 0x0D;
            case "backspace": return 0x08;
            case "backquote": return 0xC0;
            case "minus": return 0xBD;
            case "equal": return 0xBB;
            case "bracketleft": return 0xDB;
            case "bracketright": return 0xDD;
            case "backslash": return 0xDC;
            case "semicolon": return 0xBA;
            case "quote": return 0xDE;
            case "comma": return 0xBC;
            case "period": return 0xBE;
            case "slash": return 0xBF;
            case "insert": return 0x2D;
            case "delete": return 0x2E;
            case "home": return 0x24;
            case "end": return 0x23;
            case "pageup": return 0x21;
            case "pagedown": return 0x22;
            case "left": return 0x25;
            case "up": return 0x26;
            case "right": return 0x27;
            case "down": return 0x28;
            case "scrolllock": return 0x91;
            case "pause": return 0x13;
            case "contextmenu": return 0x5D;
            default: return 0;
        }
    }

    private static void Log(string msg)
    {
        try
        {
            lock (logLock)
            {
                if (logPath == null) logPath = Path.Combine(Path.GetTempPath(), "lingolearn-lens.log");
                FileInfo fi = new FileInfo(logPath);
                if (fi.Exists && fi.Length > 65536) fi.Delete();
                File.AppendAllText(logPath, DateTime.Now.ToString("HH:mm:ss.fff") + " " + msg + Environment.NewLine);
            }
        }
        catch { }
    }

    public static void SetAuto(bool on) { autoMode = on; Log("auto=" + (on ? "1" : "0")); }
    public static void SetWatchClicks(bool on) { watchClicks = on; }
    public static void SetHostPid(int pid) { hostPid = pid; Log("hostpid=" + pid); }

    public static void SetTriggerMode(string mode)
    {
        string raw = (mode ?? "both").Trim().ToLowerInvariant();
        if (raw == "hold") { triggerMode = TRIG_HOLD; triggerName = "hold"; }
        else if (raw == "after") { triggerMode = TRIG_AFTER; triggerName = "after"; }
        else { triggerMode = TRIG_BOTH; triggerName = "both"; }
        Log("trigger=" + triggerName);
        Emit("{\"trigger\":" + JsonQuote(triggerName) + "}");
    }

    public static void SetModifier(string mode)
    {
        string raw = (mode ?? "ctrl").Trim().ToLowerInvariant();
        if (raw == "none" || raw == "")
        {
            modMask = MOD_NONE;
            extraVk1 = 0;
            extraVk2 = 0;
            extraVk3 = 0;
            modName = "none";
            Log("mod=none");
            Emit("{\"mod\":\"none\"}");
            return;
        }

        int mask = MOD_NONE;
        int vk1 = 0, vk2 = 0, vk3 = 0;
        int totalKeys = 0;
        List<string> extras = new List<string>(3);
        string[] parts = raw.Split(new char[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
        foreach (string rawPart in parts)
        {
            if (totalKeys >= 3) break;
            string tok = rawPart.Trim();
            if ((tok == "ctrl" || tok == "control") && (mask & MOD_CTRL) == 0) { mask |= MOD_CTRL; totalKeys++; }
            else if ((tok == "alt" || tok == "option") && (mask & MOD_ALT) == 0) { mask |= MOD_ALT; totalKeys++; }
            else if (tok == "shift" && (mask & MOD_SHIFT) == 0) { mask |= MOD_SHIFT; totalKeys++; }
            else if ((tok == "win" || tok == "meta" || tok == "super") && (mask & MOD_WIN) == 0) { mask |= MOD_WIN; totalKeys++; }
            else
            {
                int vk = TokenToVk(tok);
                if (vk != 0 && vk != vk1 && vk != vk2 && vk != vk3)
                {
                    if (vk1 == 0) vk1 = vk;
                    else if (vk2 == 0) vk2 = vk;
                    else if (vk3 == 0) vk3 = vk;
                    extras.Add(tok);
                    totalKeys++;
                }
            }
        }

        if (mask == MOD_NONE && vk1 == 0)
        {
            mask = MOD_CTRL;
        }

        List<string> canonicalParts = new List<string>(4);
        if ((mask & MOD_CTRL) != 0) canonicalParts.Add("ctrl");
        if ((mask & MOD_ALT) != 0) canonicalParts.Add("alt");
        if ((mask & MOD_SHIFT) != 0) canonicalParts.Add("shift");
        if ((mask & MOD_WIN) != 0) canonicalParts.Add("win");
        foreach (string exTok in extras) canonicalParts.Add(exTok);

        string canonical = string.Join("+", canonicalParts.ToArray());
        modMask = mask;
        extraVk1 = vk1;
        extraVk2 = vk2;
        extraVk3 = vk3;
        modName = canonical;
        Log("mod=" + canonical);
        Emit("{\"mod\":" + JsonQuote(canonical) + "}");
    }

    public static void RequestCaptureAtCursor()
    {
        POINT p;
        GetCursorPos(out p);
        TriggerCapture(p.X, p.Y, p.X, p.Y, false);
    }

    public static void Ping()
    {
        POINT p;
        GetCursorPos(out p);
        Emit("{\"pong\":true,\"x\":" + p.X + ",\"y\":" + p.Y + ",\"mod\":" + JsonQuote(modName) + ",\"trigger\":" + JsonQuote(triggerName) + "}");
    }

    public static void Pos()
    {
        int x, y;
        if (hasCursor)
        {
            x = lastCursorX;
            y = lastCursorY;
        }
        else
        {
            POINT p;
            GetCursorPos(out p);
            x = p.X;
            y = p.Y;
        }
        Emit("{\"pos\":true,\"x\":" + x + ",\"y\":" + y + "}");
    }

    public static void ClipTest()
    {
        bool ok = false;
        try
        {
            string orig = GetClipboardText();
            bool wrote = SetClipboardText("__LL_CLIP_TEST__");
            string back = GetClipboardText();
            ok = wrote && back == "__LL_CLIP_TEST__";
            if (string.IsNullOrEmpty(orig)) SetClipboardText(null);
            else SetClipboardText(orig);
        }
        catch { ok = false; }
        Log("cliptest=" + (ok ? "ok" : "fail"));
        Emit("{\"cliptest\":" + (ok ? "true" : "false") + "}");
    }

    private static void TriggerCapture(int sx, int sy, int ex, int ey, bool checkOwn)
    {
        Interlocked.Increment(ref captureGen);
        lock (captureLock)
        {
            reqStartX = sx;
            reqStartY = sy;
            reqEndX = ex;
            reqEndY = ey;
            reqCheckOwn = checkOwn;
            hasCaptureReq = true;
        }
        captureSignal.Set();
    }

    private static void TriggerDismiss(int x, int y)
    {
        lock (dismissLock)
        {
            dismissX = x;
            dismissY = y;
            hasDismissReq = true;
        }
        dismissSignal.Set();
    }

    private static bool IsOwnWindowForeground()
    {
        if (hostPid == 0) return false;
        try
        {
            IntPtr hwnd = GetForegroundWindow();
            if (hwnd == IntPtr.Zero) return false;
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            return pid == (uint)hostPid;
        }
        catch { return false; }
    }

    public static void Rehook()
    {
        if (hookThreadId != 0)
        {
            try { PostThreadMessage(hookThreadId, WM_APP_REHOOK, IntPtr.Zero, IntPtr.Zero); } catch { }
        }
    }

    public static void Start()
    {
        if (running) return;
        running = true;
        try
        {
            uint dt = GetDoubleClickTime();
            if (dt >= 100 && dt <= 2000) cachedDblClickTime = dt;
            int cx = GetSystemMetrics(36);
            int cy = GetSystemMetrics(37);
            if (cx > 0) cachedCxDoubleClk = cx;
            if (cy > 0) cachedCyDoubleClk = cy;
        }
        catch { }

        Log("watcher starting");

        Thread worker = new Thread(WorkerLoop);
        worker.IsBackground = true;
        worker.Start();

        Thread dismissWorker = new Thread(DismissLoop);
        dismissWorker.IsBackground = true;
        dismissWorker.Start();

        Thread hookThread = new Thread(HookLoop);
        hookThread.IsBackground = true;
        hookThread.Start();
    }

    public static void Stop()
    {
        running = false;
        Log("watcher stopping");
        try { captureSignal.Set(); } catch { }
        try { dismissSignal.Set(); } catch { }
        if (hookThreadId != 0)
        {
            try { PostThreadMessage(hookThreadId, 0x0012 /* WM_QUIT */, IntPtr.Zero, IntPtr.Zero); } catch { }
        }
        if (mouseHookId != IntPtr.Zero)
        {
            UnhookWindowsHookEx(mouseHookId);
            mouseHookId = IntPtr.Zero;
        }
        if (kbdHookId != IntPtr.Zero)
        {
            UnhookWindowsHookEx(kbdHookId);
            kbdHookId = IntPtr.Zero;
        }
    }

    private static void InstallHooks()
    {
        if (mouseHookId != IntPtr.Zero) { UnhookWindowsHookEx(mouseHookId); mouseHookId = IntPtr.Zero; }
        if (kbdHookId != IntPtr.Zero) { UnhookWindowsHookEx(kbdHookId); kbdHookId = IntPtr.Zero; }
        IntPtr hMod = GetModuleHandle(null);
        mouseProc = MouseHookCallback;
        kbdProc = KeyboardHookCallback;
        mouseHookId = SetWindowsHookEx(WH_MOUSE_LL, mouseProc, hMod, 0);
        int err = Marshal.GetLastWin32Error();
        kbdHookId = SetWindowsHookEx(WH_KEYBOARD_LL, kbdProc, hMod, 0);
        if (mouseHookId == IntPtr.Zero)
        {
            Log("mouse hook install FAILED err=" + err);
            Emit("{\"hook\":false,\"err\":" + err + "}");
        }
        else
        {
            Log("hooks installed (kbd=" + (kbdHookId != IntPtr.Zero ? "1" : "0") + ")");
            Emit("{\"hook\":true,\"kbd\":" + (kbdHookId != IntPtr.Zero ? "true" : "false") + "}");
        }
    }

    private static void HookLoop()
    {
        hookThreadId = GetCurrentThreadId();
        InstallHooks();
        MSG msg;
        while (running)
        {
            int res = GetMessage(out msg, IntPtr.Zero, 0, 0);
            if (res == 0 || res == -1) break;
            if (msg.message == WM_APP_REHOOK)
            {
                Log("rehook requested");
                InstallHooks();
                continue;
            }
            TranslateMessage(ref msg);
            DispatchMessage(ref msg);
        }
        if (mouseHookId != IntPtr.Zero)
        {
            UnhookWindowsHookEx(mouseHookId);
            mouseHookId = IntPtr.Zero;
        }
        if (kbdHookId != IntPtr.Zero)
        {
            UnhookWindowsHookEx(kbdHookId);
            kbdHookId = IntPtr.Zero;
        }
    }

    private static bool IsSelectionFresh()
    {
        if (!hasRecentSelection) return false;
        int age = unchecked(Environment.TickCount - recentSelTick);
        return age >= 0 && age <= 10000;
    }

    private static void FireKeyboardSelectionCapture()
    {
        int x, y;
        if (IsSelectionFresh())
        {
            x = recentSelX;
            y = recentSelY;
        }
        else if (hasCursor)
        {
            x = lastCursorX;
            y = lastCursorY;
        }
        else
        {
            POINT p;
            GetCursorPos(out p);
            x = p.X;
            y = p.Y;
        }
        hasRecentSelection = false;
        TriggerCapture(x, y, x, y, true);
    }

    // Ultra-fast, zero-allocation WH_MOUSE_LL callback.
    private static IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            int msg = wParam.ToInt32();
            if (msg == WM_MOUSEMOVE)
            {
                lastCursorX = Marshal.ReadInt32(lParam, 0);
                lastCursorY = Marshal.ReadInt32(lParam, 4);
                hasCursor = true;
            }
            else if (msg == WM_LBUTTONDOWN)
            {
                uint flags = unchecked((uint)Marshal.ReadInt32(lParam, 12));
                if ((flags & LLMHF_INJECTED) == 0)
                {
                    int x = Marshal.ReadInt32(lParam, 0);
                    int y = Marshal.ReadInt32(lParam, 4);
                    lastCursorX = x;
                    lastCursorY = y;
                    hasCursor = true;

                    if (watchClicks) TriggerDismiss(x, y);

                    if (autoMode)
                    {
                        if (!IsHotkeySatisfied(0))
                        {
                            hotkeyUsedForMouse = false;
                            chordFiredOnDown = false;
                        }
                        downFlag = true;
                        downX = x;
                        downY = y;
                        downWithMod = IsHotkeySatisfied(0);
                    }
                }
            }
            else if (msg == WM_LBUTTONUP && autoMode)
            {
                uint flags = unchecked((uint)Marshal.ReadInt32(lParam, 12));
                if ((flags & LLMHF_INJECTED) == 0)
                {
                    int x = Marshal.ReadInt32(lParam, 0);
                    int y = Marshal.ReadInt32(lParam, 4);
                    uint time = unchecked((uint)Marshal.ReadInt32(lParam, 16));
                    lastCursorX = x;
                    lastCursorY = y;
                    hasCursor = true;

                    bool noneHotkey = IsHotkeyNone();
                    bool modActive = noneHotkey || downWithMod || IsHotkeySatisfied(0);
                    downWithMod = false;

                    bool allowHold = (triggerMode == TRIG_BOTH || triggerMode == TRIG_HOLD) || noneHotkey;
                    bool dragGesture = false;
                    bool selectionMade = false;

                    if (downFlag)
                    {
                        downFlag = false;
                        int dx = x - downX;
                        int dy = y - downY;
                        if (dx * dx + dy * dy >= 16)
                        {
                            dragGesture = true;
                            selectionMade = true;
                            lastUpValid = false;
                            clickCount = 0;
                        }
                    }

                    if (!dragGesture)
                    {
                        uint delta = unchecked(time - lastUpTick);
                        bool sameSpot = lastUpValid
                            && delta <= cachedDblClickTime
                            && Math.Abs(x - lastUpX) <= cachedCxDoubleClk
                            && Math.Abs(y - lastUpY) <= cachedCyDoubleClk;
                        clickCount = sameSpot ? (clickCount + 1) : 1;
                        lastUpValid = true;
                        lastUpTick = time;
                        lastUpX = x;
                        lastUpY = y;

                        if (clickCount == 2 || clickCount == 3)
                        {
                            selectionMade = true;
                        }
                        if (clickCount >= 3)
                        {
                            clickCount = 0;
                            lastUpValid = false;
                        }
                    }

                    if (selectionMade)
                    {
                        if (modActive && allowHold)
                        {
                            hotkeyUsedForMouse = true;
                            pendingModOnlyChord = false;
                            hasRecentSelection = false;
                            int sx = dragGesture ? downX : x;
                            int sy = dragGesture ? downY : y;
                            TriggerCapture(sx, sy, x, y, true);
                        }
                        else if (!noneHotkey)
                        {
                            // Remember this selection so "Select text + Hotkey" works right after
                            hasRecentSelection = true;
                            recentSelTick = Environment.TickCount;
                            recentSelX = x;
                            recentSelY = y;
                        }
                    }
                    else
                    {
                        // Plain single click clears previous selection tracking
                        hasRecentSelection = false;
                    }
                }
            }
        }
        return CallNextHookEx(mouseHookId, nCode, wParam, lParam);
    }

    // Ultra-fast, zero-allocation WH_KEYBOARD_LL callback for "Select text + Hotkey".
    private static IntPtr KeyboardHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && autoMode && !IsHotkeyNone() && (triggerMode == TRIG_BOTH || triggerMode == TRIG_AFTER))
        {
            uint flags = unchecked((uint)Marshal.ReadInt32(lParam, 8));
            if ((flags & LLKHF_INJECTED) == 0)
            {
                int msg = wParam.ToInt32();
                int vk = Marshal.ReadInt32(lParam, 0);
                bool isDown = (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN);
                bool isUp = (msg == WM_KEYUP || msg == WM_SYSKEYUP);
                bool hasExtraVk = (extraVk1 != 0 || extraVk2 != 0 || extraVk3 != 0);

                if (isDown)
                {
                    if (!IsVkPartOfHotkey(vk))
                    {
                        otherKeyDuringChord = true;
                        pendingModOnlyChord = false;
                        chordFiredOnDown = false;
                    }
                    else if (!hasExtraVk)
                    {
                        // Modifier-only hotkey (e.g. Ctrl, Alt, Ctrl+Shift):
                        // arm when the full modifier set is down, fire on clean release.
                        if (!otherKeyDuringChord && !hotkeyUsedForMouse && IsHotkeySatisfied(vk))
                        {
                            pendingModOnlyChord = true;
                        }
                    }
                    else
                    {
                        // Hotkey includes at least one non-modifier key (e.g. F2, Alt+Q, Ctrl+Shift+A, Q+W):
                        if (!chordFiredOnDown && !hotkeyUsedForMouse && IsHotkeySatisfied(vk))
                        {
                            // Single plain typing key (no modifiers, not a function key, only 1 key)
                            // only fires after a recent selection so normal typing never misfires.
                            bool isSinglePlainKey = (modMask == MOD_NONE && extraVk2 == 0 && extraVk3 == 0 && !IsFunctionKey(extraVk1));
                            if (!isSinglePlainKey || IsSelectionFresh())
                            {
                                chordFiredOnDown = true;
                                FireKeyboardSelectionCapture();
                            }
                        }
                    }
                }
                else if (isUp)
                {
                    if (IsVkPartOfHotkey(vk))
                    {
                        if (!hasExtraVk && pendingModOnlyChord && !otherKeyDuringChord && !hotkeyUsedForMouse)
                        {
                            pendingModOnlyChord = false;
                            // Single modifier (e.g. Ctrl alone) requires a fresh selection so
                            // random Ctrl taps don't misfire; multi-modifier (e.g. Ctrl+Shift) works anytime.
                            bool singleMod = IsSingleModifierMask(modMask);
                            if (!singleMod || IsSelectionFresh())
                            {
                                FireKeyboardSelectionCapture();
                            }
                        }
                        chordFiredOnDown = false;
                    }

                    // Once no hotkey keys remain held, reset per-chord flags
                    if (!IsHotkeySatisfied(0))
                    {
                        hotkeyUsedForMouse = false;
                        otherKeyDuringChord = false;
                        pendingModOnlyChord = false;
                    }
                }
            }
        }
        return CallNextHookEx(kbdHookId, nCode, wParam, lParam);
    }

    private static void DismissLoop()
    {
        while (running)
        {
            dismissSignal.WaitOne();
            if (!running) break;
            int x, y;
            lock (dismissLock)
            {
                if (!hasDismissReq) continue;
                x = dismissX;
                y = dismissY;
                hasDismissReq = false;
            }
            Emit("{\"dismiss\":true,\"x\":" + x + ",\"y\":" + y + "}");
        }
    }

    private static void WorkerLoop()
    {
        while (running)
        {
            captureSignal.WaitOne();
            if (!running) break;

            while (running)
            {
                int sx, sy, ex, ey;
                bool checkOwn;
                int myGen;
                lock (captureLock)
                {
                    if (!hasCaptureReq) break;
                    sx = reqStartX;
                    sy = reqStartY;
                    ex = reqEndX;
                    ey = reqEndY;
                    checkOwn = reqCheckOwn;
                    hasCaptureReq = false;
                    myGen = ReadCaptureGen();
                }

                try
                {
                    if (checkOwn && IsOwnWindowForeground())
                    {
                        Log("capture skipped (own foreground)");
                        continue;
                    }
                    Log("capture start");
                    string text = CaptureSelection(myGen);
                    if (!string.IsNullOrEmpty(text) && ReadCaptureGen() == myGen)
                    {
                        Log("capture got " + text.Length + " chars");
                        Emit("{\"ok\":true,\"text\":" + JsonQuote(text) + ",\"x\":" + ex + ",\"y\":" + ey + "}");
                    }
                    else
                    {
                        Log("capture empty");
                    }
                }
                catch (Exception exObj)
                {
                    Log("worker error: " + exObj.Message);
                    try { Console.Error.WriteLine("worker: " + exObj.Message); } catch { }
                }
            }
        }
    }

    private static string CaptureSelection(int myGen)
    {
        Thread.Sleep(25);
        if (ReadCaptureGen() != myGen) return null;

        string original = GetClipboardText();
        uint seqBefore = GetClipboardSequenceNumber();

        SendCopy();

        string captured = null;
        uint seqAfterRead = seqBefore;
        bool resent = false;
        Stopwatch sw = Stopwatch.StartNew();

        while (sw.ElapsedMilliseconds < 650)
        {
            if (ReadCaptureGen() != myGen) return null;
            Thread.Sleep(10);
            uint seqNow = GetClipboardSequenceNumber();
            if (seqNow != seqBefore)
            {
                for (int tries = 0; tries < 6; tries++)
                {
                    captured = GetClipboardText();
                    if (!string.IsNullOrEmpty(captured)) break;
                    Thread.Sleep(8);
                }
                seqAfterRead = GetClipboardSequenceNumber();
                break;
            }
            if (!resent && sw.ElapsedMilliseconds >= 200)
            {
                resent = true;
                SendCopy();
            }
        }

        uint seqFinal = GetClipboardSequenceNumber();
        if (seqFinal != seqBefore && seqFinal == seqAfterRead)
        {
            if (string.IsNullOrEmpty(original))
            {
                SetClipboardText(null);
            }
            else
            {
                SetClipboardText(original);
            }
        }

        return captured;
    }

    private static INPUT MakeKeyInput(ushort vk, bool keyUp, bool extended)
    {
        INPUT inp = new INPUT();
        inp.type = INPUT_KEYBOARD;
        inp.u.ki.wVk = vk;
        inp.u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
        inp.u.ki.dwFlags = (keyUp ? KEYEVENTF_KEYUP : 0) | (extended ? KEYEVENTF_EXTENDEDKEY : 0);
        inp.u.ki.time = 0;
        inp.u.ki.dwExtraInfo = IntPtr.Zero;
        return inp;
    }

    private static void SendCopy()
    {
        bool lCtrl = IsKeyDown(VK_LCONTROL);
        bool rCtrl = IsKeyDown(VK_RCONTROL);
        bool lAlt = IsKeyDown(VK_LMENU);
        bool rAlt = IsKeyDown(VK_RMENU);
        bool lShift = IsKeyDown(VK_LSHIFT);
        bool rShift = IsKeyDown(VK_RSHIFT);
        bool lWin = IsKeyDown(VK_LWIN);
        bool rWin = IsKeyDown(VK_RWIN);

        // Always press our own Ctrl key (the opposite side if the user is holding
        // one) so even if the user releases their Ctrl key mid-capture, Ctrl+C
        // still lands cleanly and never types a bare 'c'.
        ushort ctrlVk = (lCtrl && !rCtrl) ? VK_RCONTROL : VK_LCONTROL;
        bool ctrlExt = (ctrlVk == VK_RCONTROL);

        List<INPUT> downSeq = new List<INPUT>(12);
        downSeq.Add(MakeKeyInput(ctrlVk, false, ctrlExt));

        if (lAlt) downSeq.Add(MakeKeyInput(VK_LMENU, true, false));
        if (rAlt) downSeq.Add(MakeKeyInput(VK_RMENU, true, true));
        if (lShift) downSeq.Add(MakeKeyInput(VK_LSHIFT, true, false));
        if (rShift) downSeq.Add(MakeKeyInput(VK_RSHIFT, true, true));
        if (lWin) downSeq.Add(MakeKeyInput(VK_LWIN, true, true));
        if (rWin) downSeq.Add(MakeKeyInput(VK_RWIN, true, true));

        // Release any held custom non-modifier hotkey keys so apps see a pure Ctrl+C
        int vk1 = extraVk1, vk2 = extraVk2, vk3 = extraVk3;
        if (vk1 != 0 && vk1 != VK_C && IsKeyDown(vk1)) downSeq.Add(MakeKeyInput((ushort)vk1, true, false));
        if (vk2 != 0 && vk2 != VK_C && IsKeyDown(vk2)) downSeq.Add(MakeKeyInput((ushort)vk2, true, false));
        if (vk3 != 0 && vk3 != VK_C && IsKeyDown(vk3)) downSeq.Add(MakeKeyInput((ushort)vk3, true, false));

        downSeq.Add(MakeKeyInput(VK_C, false, false));

        int cbSize = Marshal.SizeOf(typeof(INPUT));
        SendInput((uint)downSeq.Count, downSeq.ToArray(), cbSize);

        Thread.Sleep(20);

        List<INPUT> upSeq = new List<INPUT>(2);
        upSeq.Add(MakeKeyInput(VK_C, true, false));
        upSeq.Add(MakeKeyInput(ctrlVk, true, ctrlExt));
        SendInput((uint)upSeq.Count, upSeq.ToArray(), cbSize);
    }

    private static string GetClipboardText()
    {
        bool opened = false;
        try
        {
            if (!IsClipboardFormatAvailable(CF_UNICODETEXT)) return null;
            for (int attempt = 0; attempt < 8; attempt++)
            {
                if (OpenClipboard(IntPtr.Zero)) { opened = true; break; }
                Thread.Sleep(10);
            }
            if (!opened) return null;
            IntPtr h = GetClipboardData(CF_UNICODETEXT);
            if (h == IntPtr.Zero) return null;
            IntPtr ptr = GlobalLock(h);
            if (ptr == IntPtr.Zero) return null;
            string s;
            try { s = Marshal.PtrToStringUni(ptr); }
            finally { GlobalUnlock(h); }
            return s;
        }
        catch { return null; }
        finally { if (opened) CloseClipboard(); }
    }

    private static bool SetClipboardText(string text)
    {
        bool opened = false;
        try
        {
            for (int attempt = 0; attempt < 8; attempt++)
            {
                if (OpenClipboard(IntPtr.Zero)) { opened = true; break; }
                Thread.Sleep(10);
            }
            if (!opened) return false;
            EmptyClipboard();
            if (string.IsNullOrEmpty(text)) return true;
            int bytes = (text.Length + 1) * 2;
            IntPtr h = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)bytes);
            if (h == IntPtr.Zero) return false;
            IntPtr ptr = GlobalLock(h);
            if (ptr == IntPtr.Zero) { GlobalFree(h); return false; }
            try
            {
                char[] data = new char[text.Length + 1];
                text.CopyTo(0, data, 0, text.Length);
                data[text.Length] = '\0';
                Marshal.Copy(data, 0, ptr, data.Length);
            }
            finally { GlobalUnlock(h); }
            IntPtr res = SetClipboardData(CF_UNICODETEXT, h);
            if (res == IntPtr.Zero) { GlobalFree(h); return false; }
            return true;
        }
        catch { return false; }
        finally { if (opened) CloseClipboard(); }
    }

    private static void Emit(string json)
    {
        try
        {
            string b64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(json));
            lock (emitLock)
            {
                Console.WriteLine(b64);
                Console.Out.Flush();
            }
        }
        catch { }
    }

    private static string JsonQuote(string s)
    {
        StringBuilder sb = new StringBuilder();
        sb.Append('"');
        foreach (char c in s)
        {
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 32) sb.Append("\\u").Append(((int)c).ToString("x4"));
                    else sb.Append(c);
                    break;
            }
        }
        sb.Append('"');
        return sb.ToString();
    }
}
'@

Add-Type -TypeDefinition $csharp -ReferencedAssemblies 'System.dll', 'System.Core.dll'

[LLWatch]::Start()
[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $cmd = $line.Trim()
    if ($cmd -eq 'QUIT') { break }
    elseif ($cmd -eq 'CAPTURE') { [LLWatch]::RequestCaptureAtCursor() }
    elseif ($cmd -eq 'PING') { [LLWatch]::Ping() }
    elseif ($cmd -eq 'REHOOK') { [LLWatch]::Rehook() }
    elseif ($cmd -eq 'POS') { [LLWatch]::Pos() }
    elseif ($cmd -eq 'CLIPTEST') { [LLWatch]::ClipTest() }
    elseif ($cmd -eq 'AUTO:1') { [LLWatch]::SetAuto($true) }
    elseif ($cmd -eq 'AUTO:0') { [LLWatch]::SetAuto($false) }
    elseif ($cmd -like 'MOD:*') {
        try { [LLWatch]::SetModifier($cmd.Substring(4)) } catch {}
    }
    elseif ($cmd -like 'TRIGGER:*') {
        try { [LLWatch]::SetTriggerMode($cmd.Substring(8)) } catch {}
    }
    elseif ($cmd -eq 'WATCH:1') { [LLWatch]::SetWatchClicks($true) }
    elseif ($cmd -eq 'WATCH:0') { [LLWatch]::SetWatchClicks($false) }
    elseif ($cmd -like 'HOSTPID:*') {
        try { [LLWatch]::SetHostPid([int]$cmd.Substring(8)) } catch {}
    }
}

[LLWatch]::Stop()
