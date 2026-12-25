// Reads clipboards of our own making with the helper's Clip class (clip.test.js).
// It moves to a window station of its own first, and each of those has its own
// clipboard: the user's is never read or changed. If that fails, nothing runs.
using System;
using System.Runtime.InteropServices;
using System.Text;

static class ClipTest {
  static int Main() {
    IntPtr mine = CreateWindowStation(null, 0, 0x37F, IntPtr.Zero);
    if (mine == IntPtr.Zero || GetProcessWindowStation() == mine || !SetProcessWindowStation(mine)) { Console.WriteLine("no window station: " + Marshal.GetLastWin32Error()); return 1; }
    var name = new StringBuilder(256); int need;
    GetUserObjectInformation(GetProcessWindowStation(), 2, name, 512, out need);
    if (name.ToString() == "WinSta0") { Console.WriteLine("still the user's"); return 1; }
    Say("empty");
    Say("text", "13", "Home_5G\r\nपानी 💧 \"a\\b\"");
    Say("empty text", "13", "");
    Say("long", "13", new string('x', 200001));
    Say("just fits", "13", new string('x', 200000));
    Say("not text", "SomeAppsPicture", "1");
    Say("monitor", "13", "secret", "ExcludeClipboardContentFromMonitorProcessing", "");
    Say("viewer", "13", "secret", "Clipboard Viewer Ignore", "1");
    Say("history 0", "13", "secret", "CanIncludeInClipboardHistory", "\0\0");
    Say("cloud 0", "13", "secret", "CanUploadToCloudClipboard", "\0\0");
    Say("history unreadable", "13", "secret", "CanIncludeInClipboardHistory", "");
    Say("history 1", "13", "fine", "CanIncludeInClipboardHistory", "\u0001\0");
    return 0;
  }

  static void Say(string what, params string[] formats) {
    if (!OpenClipboard(IntPtr.Zero)) throw new Exception("not open");
    EmptyClipboard();
    for (int i = 0; i < formats.Length; i += 2) {
      uint f; if (!uint.TryParse(formats[i], out f)) f = RegisterClipboardFormat(formats[i]);
      byte[] b = Encoding.Unicode.GetBytes(formats[i + 1] + (f == 13 ? "\0" : ""));
      IntPtr h = GlobalAlloc(2, (UIntPtr)(uint)Math.Max(1, b.Length)), p = GlobalLock(h);
      Marshal.Copy(b, 0, p, b.Length);
      GlobalUnlock(h);
      SetClipboardData(f, h);
    }
    CloseClipboard();
    Console.WriteLine(what + "|" + Clip.Json("7"));
  }

  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateWindowStation(string name, uint flags, uint access, IntPtr sec);
  [DllImport("user32.dll")] static extern bool SetProcessWindowStation(IntPtr s);
  [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr o, int what, StringBuilder s, int size, out int need);
  [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr w);
  [DllImport("user32.dll")] static extern bool EmptyClipboard();
  [DllImport("user32.dll")] static extern bool CloseClipboard();
  [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint format, IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr size);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h);
}
