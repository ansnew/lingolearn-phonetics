# LingoLearn Lens - selection capturer (fallback path).
# Saves the current clipboard text, sends Ctrl+C cleanly via SendInput
# (releasing any held Alt/Shift/Win modifiers so Ctrl+Shift+G never turns into
# Ctrl+Shift+C), waits via lock-free GetClipboardSequenceNumber() polling,
# restores the original clipboard, then prints EXACTLY ONE line:
# base64(UTF8(JSON)) where JSON is {"ok":true,"text":"..."} or {"ok":false}.

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
Add-Type -AssemblyName System.Windows.Forms

if (-not ('LL.LLKeys' -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
namespace LL {
    public static class LLKeys {
        private const uint INPUT_KEYBOARD = 1;
        private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const ushort VK_LSHIFT = 0xA0;
        private const ushort VK_RSHIFT = 0xA1;
        private const ushort VK_LCONTROL = 0xA2;
        private const ushort VK_RCONTROL = 0xA3;
        private const ushort VK_LMENU = 0xA4;
        private const ushort VK_RMENU = 0xA5;
        private const ushort VK_LWIN = 0x5B;
        private const ushort VK_RWIN = 0x5C;
        private const ushort VK_C = 0x43;

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Explicit)]
        private struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT { public uint type; public INPUTUNION u; }

        [DllImport("user32.dll")]
        public static extern uint GetClipboardSequenceNumber();
        [DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int vKey);
        [DllImport("user32.dll")]
        private static extern uint MapVirtualKey(uint uCode, uint uMapType);
        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        private static bool IsDown(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
        private static INPUT Make(ushort vk, bool up, bool ext) {
            INPUT i = new INPUT();
            i.type = INPUT_KEYBOARD;
            i.u.ki.wVk = vk;
            i.u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
            i.u.ki.dwFlags = (up ? KEYEVENTF_KEYUP : 0) | (ext ? KEYEVENTF_EXTENDEDKEY : 0);
            return i;
        }
        public static void SendCopy() {
            bool lCtrl = IsDown(VK_LCONTROL), rCtrl = IsDown(VK_RCONTROL);
            bool pressedCtrl = false;
            List<INPUT> down = new List<INPUT>(8);
            if (!lCtrl && !rCtrl) { down.Add(Make(VK_LCONTROL, false, false)); pressedCtrl = true; }
            if (IsDown(VK_LMENU)) down.Add(Make(VK_LMENU, true, false));
            if (IsDown(VK_RMENU)) down.Add(Make(VK_RMENU, true, true));
            if (IsDown(VK_LSHIFT)) down.Add(Make(VK_LSHIFT, true, false));
            if (IsDown(VK_RSHIFT)) down.Add(Make(VK_RSHIFT, true, true));
            if (IsDown(VK_LWIN)) down.Add(Make(VK_LWIN, true, true));
            if (IsDown(VK_RWIN)) down.Add(Make(VK_RWIN, true, true));
            down.Add(Make(VK_C, false, false));
            int cb = Marshal.SizeOf(typeof(INPUT));
            SendInput((uint)down.Count, down.ToArray(), cb);
            Thread.Sleep(15);
            List<INPUT> up = new List<INPUT>(2);
            up.Add(Make(VK_C, true, false));
            if (pressedCtrl) up.Add(Make(VK_LCONTROL, true, false));
            SendInput((uint)up.Count, up.ToArray(), cb);
        }
    }
}
"@
}

$original = ''
try { $original = [string][System.Windows.Forms.Clipboard]::GetText() } catch {}
$seqBefore = [LL.LLKeys]::GetClipboardSequenceNumber()
$seqAfterRead = $seqBefore

$success = $false
$captured = ''
try {
    [LL.LLKeys]::SendCopy()

    $resent = $false
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt 650) {
        Start-Sleep -Milliseconds 10
        $seqNow = [LL.LLKeys]::GetClipboardSequenceNumber()
        if ($seqNow -ne $seqBefore) {
            for ($i = 0; $i -lt 6; $i++) {
                $t = ''
                try { $t = [string][System.Windows.Forms.Clipboard]::GetText() } catch {}
                if ($t) {
                    $captured = $t
                    $success = $true
                    break
                }
                Start-Sleep -Milliseconds 8
            }
            $seqAfterRead = [LL.LLKeys]::GetClipboardSequenceNumber()
            break
        }
        if (-not $resent -and $sw.ElapsedMilliseconds -ge 200) {
            $resent = $true
            [LL.LLKeys]::SendCopy()
        }
    }
} catch {
    $success = $false
} finally {
    try {
        $seqFinal = [LL.LLKeys]::GetClipboardSequenceNumber()
        if ($seqFinal -ne $seqBefore -and $seqFinal -eq $seqAfterRead) {
            if ($original) {
                [System.Windows.Forms.Clipboard]::SetText($original)
            } else {
                try { [System.Windows.Forms.Clipboard]::Clear() } catch {}
            }
        }
    } catch {}
}

$payload = @{ ok = $success; text = $captured } | ConvertTo-Json -Compress
$bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
[Console]::Out.WriteLine([Convert]::ToBase64String($bytes))
[Console]::Out.Flush()
