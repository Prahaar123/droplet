// ccd.exe: droplet's Windows helper. Reads one command per line on stdin and
// writes one JSON object per line on stdout. Compiled on first run with the
// C# 5 compiler that ships with Windows (see helper/index.js), so: no string
// interpolation, no ?. , no expression-bodied members, no out var.
//
// Covers: master and per-app volume, the default output device, built-in
// screen brightness (WMI), external monitor brightness (DDC/CI), the Wi-Fi and
// Bluetooth radios, paired Bluetooth devices, the power mode and media keys.
//
// stdin commands:
//   watch 1|0              poll the audio state every 400 ms while 1
//   mouse 1|0              report mouse-downs anywhere ({"type":"down"}) while 1
//   refresh                send every state once (audio, display, radios, bt, power)
//   vol <0..1>             master volume       mute 1|0
//   appvol <pid> <0..1>    an app's volume     appmute <pid> 1|0
//   device <endpoint id>   make it the default output for every role
//   bright <0..100>        built-in screen     mon <index> <0..100>
//   scan                   look for Wi-Fi networks (wifi.js reads the result)
//   radio wifi|bt 1|0
//   night 1|0   dark 1|0   hotspot 1|0
//   power efficiency|balanced|performance
//   media play|next|prev

using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Management;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32;
using Windows.Devices.Bluetooth;
using Windows.Devices.Enumeration;
using Windows.Devices.Radios;
using Windows.Foundation;
using Windows.Networking.Connectivity;
using Windows.Networking.NetworkOperators;

static class Program {
  static readonly object outLock = new object();
  static string lastAudio = "";
  static bool watching = false;

  [MTAThread]
  static int Main() {
    Console.OutputEncoding = new UTF8Encoding(false);
    Console.InputEncoding = new UTF8Encoding(false);
    var queue = new BlockingCollection<string>();
    var reader = new Thread(delegate () {
      string line;
      while ((line = Console.ReadLine()) != null) {
        line = line.Trim();
        // Brightness has its own thread: the audio polling never holds it up.
        if (line.StartsWith("bright ") || line.StartsWith("mon ")) Dimmer.Post(line);
        else queue.Add(line);
      }
      queue.CompleteAdding();
    });
    reader.IsBackground = true;
    reader.Start();
    Dimmer.Start();

    while (!queue.IsCompleted) {
      string first;
      bool got;
      try { got = queue.TryTake(out first, 400); } catch (InvalidOperationException) { break; }
      if (!got) {
        if (watching) SafeRun(delegate () { SendAudio(false); });
        continue;
      }
      // Sliders send many values; run only the latest one per target.
      var batch = new List<string> { first };
      string more;
      while (queue.TryTake(out more)) batch.Add(more);
      foreach (var cmd in Latest(batch)) {
        string c = cmd;
        SafeRun(delegate () { Handle(c); });
      }
    }
    Monitors.Release();
    return 0;
  }

  // Keeps the last command for each target (e.g. "vol", "appvol 1234").
  static List<string> Latest(List<string> batch) {
    var last = new Dictionary<string, int>();
    for (int i = 0; i < batch.Count; i++) last[KeyOf(batch[i])] = i;
    var result = new List<string>();
    for (int i = 0; i < batch.Count; i++) if (last[KeyOf(batch[i])] == i) result.Add(batch[i]);
    return result;
  }

  static string KeyOf(string cmd) {
    var p = cmd.Split(' ');
    if (p.Length >= 3 && (p[0] == "appvol" || p[0] == "appmute" || p[0] == "mon" || p[0] == "radio")) return p[0] + " " + p[1];
    return p[0];
  }

  public static void SafeRun(Action a) {
    try { a(); } catch (Exception e) { Error(e.GetType().Name + ": " + e.Message); }
  }

  static void Handle(string cmd) {
    if (cmd.Length == 0) return;
    var p = cmd.Split(new[] { ' ' }, 3);
    string op = p[0];
    switch (op) {
      case "watch":
        watching = p.Length > 1 && p[1] == "1";
        if (watching) SendAudio(true);
        break;
      case "mouse": Mouse.Watch(Flag(p, 1)); break;
      case "refresh":
        SendAudio(true);
        SafeRun(SendPower);
        SafeRun(SendToggles);
        Background(SendHotspot);
        SafeRun(SendRadios);
        SafeRun(delegate () { Monitors.Refresh(); SendDisplay(); });
        SafeRun(SendBluetooth);
        break;
      case "vol": Audio.SetMaster(Clamp01(Num(p, 1))); SendAudio(true); break;
      case "mute": Audio.SetMute(Flag(p, 1)); SendAudio(true); break;
      case "appvol": {
        var a = p.Length > 2 ? p[2] : "";
        Audio.SetApp(Pid(p), Clamp01(ParseNum(a)), null);
        SendAudio(true);
        break;
      }
      case "appmute": {
        var a = p.Length > 2 ? p[2] : "";
        Audio.SetApp(Pid(p), -1, a == "1");
        SendAudio(true);
        break;
      }
      case "device":
        if (p.Length > 1) { Audio.SetDefault(cmd.Substring(7).Trim()); SendAudio(true); }
        break;
      case "night": Night.Set(Flag(p, 1)); SendToggles(); break;
      case "dark": Theme.Set(Flag(p, 1)); SendToggles(); break;
      case "hotspot": {
        bool on = Flag(p, 1);
        Background(delegate () { try { Hotspot.Set(on); } finally { SendHotspot(); } });
        break;
      }
      case "radio": {
        if (p.Length < 3) return;
        Radios.Set(p[1] == "bt" ? RadioKind.Bluetooth : RadioKind.WiFi, p[2] == "1");
        SendRadios();
        break;
      }
      case "scan": Wlan.Scan(); break;
      case "power": Power.Set(p.Length > 1 ? p[1] : ""); SendPower(); break;
      case "media": Keys.Media(p.Length > 1 ? p[1] : ""); break;
      default: Error("unknown command " + op); break;
    }
  }

  // ---- output ---------------------------------------------------------------

  static void SendAudio(bool force) {
    string json = Audio.StateJson();
    if (!force && json == lastAudio) return;
    lastAudio = json;
    Write(json);
  }

  static void SendDisplay() {
    var sb = new StringBuilder("{\"type\":\"display\",\"builtin\":");
    int b = Builtin.Get();
    sb.Append(b < 0 ? "null" : b.ToString(CultureInfo.InvariantCulture));
    sb.Append(",\"monitors\":").Append(Monitors.Json()).Append('}');
    Write(sb.ToString());
  }

  static void SendRadios() {
    var sb = new StringBuilder("{\"type\":\"radios\"");
    foreach (var kind in new[] { RadioKind.WiFi, RadioKind.Bluetooth }) {
      int s = Radios.Get(kind); // -1 none, 0 off, 1 on
      sb.Append(",\"").Append(kind == RadioKind.WiFi ? "wifi" : "bt").Append("\":");
      sb.Append(s < 0 ? "null" : (s == 1 ? "true" : "false"));
    }
    Write(sb.Append('}').ToString());
  }

  static void SendBluetooth() {
    Write("{\"type\":\"bt\",\"devices\":" + Bt.Json() + "}");
  }

  static void Background(Action a) { ThreadPool.QueueUserWorkItem(delegate { SafeRun(a); }); }

  static string Bool(bool? b) { return b.HasValue ? (b.Value ? "true" : "false") : "null"; }

  static void SendToggles() {
    Write("{\"type\":\"toggles\",\"night\":" + Bool(Night.Get()) + ",\"dark\":" + Bool(Theme.IsDark()) + "}");
  }

  // Nothing while it is still switching; the end of Set reports.
  static void SendHotspot() {
    bool? on = null;
    try { if (!Hotspot.Get(out on)) return; } catch (Exception) { }
    Write("{\"type\":\"hotspot\",\"on\":" + Bool(on) + "}");
  }

  static void SendPower() {
    string m = Power.Get();
    Write("{\"type\":\"power\",\"mode\":" + (m == null ? "null" : Str(m)) + "}");
  }

  static void Error(string msg) { Write("{\"type\":\"error\",\"message\":" + Str(msg) + "}"); }

  public static void Write(string line) {
    lock (outLock) { Console.Out.Write(line + "\n"); Console.Out.Flush(); }
  }

  public static string Str(string s) {
    if (s == null) return "null";
    var sb = new StringBuilder("\"");
    foreach (char c in s) {
      switch (c) {
        case '"': sb.Append("\\\""); break;
        case '\\': sb.Append("\\\\"); break;
        case '\n': sb.Append("\\n"); break;
        case '\r': sb.Append("\\r"); break;
        case '\t': sb.Append("\\t"); break;
        default:
          if (c < 0x20 || c == '\u2028' || c == '\u2029') sb.Append("\\u").Append(((int)c).ToString("x4"));
          else sb.Append(c);
          break;
      }
    }
    return sb.Append('"').ToString();
  }

  public static string Num3(double v) { return Math.Round(v, 3).ToString(CultureInfo.InvariantCulture); }

  public static double ParseNum(string s) {
    double v;
    return double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out v) ? v : 0;
  }
  static double Num(string[] p, int i) { return p.Length > i ? ParseNum(p[i].Split(' ')[0]) : 0; }
  static bool Flag(string[] p, int i) { return p.Length > i && p[i] == "1"; }
  static uint Pid(string[] p) { uint v; return p.Length > 1 && uint.TryParse(p[1], out v) ? v : 0; }
  static double Clamp(double v, double lo, double hi) { return v < lo ? lo : (v > hi ? hi : v); }
  static float Clamp01(double v) { return (float)Clamp(v, 0, 1); }

  // WinRT IAsyncOperation without the SDK's AsTask: poll its status.
  // (Same approach as island's smtc.cs, github.com/yatinannam/island, MIT.)
  public static T Await<T>(IAsyncOperation<T> op, int timeout = 5000) {
    var sw = Stopwatch.StartNew();
    while (op.Status == AsyncStatus.Started) {
      if (sw.ElapsedMilliseconds > timeout) throw new TimeoutException("WinRT call timed out");
      Thread.Sleep(5);
    }
    if (op.Status != AsyncStatus.Completed) throw new InvalidOperationException("WinRT call " + op.Status);
    return op.GetResults();
  }
}

// ---- audio (Core Audio COM) ---------------------------------------------------

static class Audio {
  static Guid ctx = Guid.Empty;
  static readonly Dictionary<uint, string> names = new Dictionary<uint, string>();

  static IMMDeviceEnumerator Enumerator() {
    return (IMMDeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")));
  }

  static IMMDevice DefaultDevice(IMMDeviceEnumerator en) {
    IMMDevice dev;
    en.GetDefaultAudioEndpoint(EDataFlow.Render, ERole.Multimedia, out dev);
    return dev;
  }

  static T Activate<T>(IMMDevice dev, Guid iid) where T : class {
    object o;
    dev.Activate(ref iid, 23 /* CLSCTX_ALL */, IntPtr.Zero, out o);
    return (T)o;
  }

  static IAudioEndpointVolume Endpoint(IMMDevice dev) {
    return Activate<IAudioEndpointVolume>(dev, new Guid("5CDF2C82-841E-4546-9722-0CF74078229A"));
  }

  public static void SetMaster(float v) {
    var en = Enumerator();
    var dev = DefaultDevice(en);
    var ep = Endpoint(dev);
    ep.SetMasterVolumeLevelScalar(v, ref ctx);
    if (v > 0) ep.SetMute(false, ref ctx);
    Release(ep, dev, en);
  }

  public static void SetMute(bool m) {
    var en = Enumerator();
    var dev = DefaultDevice(en);
    var ep = Endpoint(dev);
    ep.SetMute(m, ref ctx);
    Release(ep, dev, en);
  }

  public static void SetDefault(string id) {
    var cfg = (IPolicyConfig)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")));
    try {
      cfg.SetDefaultEndpoint(id, ERole.Console);
      cfg.SetDefaultEndpoint(id, ERole.Multimedia);
      cfg.SetDefaultEndpoint(id, ERole.Communications);
    } finally { Marshal.ReleaseComObject(cfg); }
  }

  // vol < 0 leaves the volume; mute null leaves the mute.
  public static void SetApp(uint pid, float vol, bool? mute) {
    ForEachSession(delegate (IAudioSessionControl2 s, uint p) {
      if (p != pid) return;
      var sv = s as ISimpleAudioVolume;
      if (sv == null) return;
      if (vol >= 0) { sv.SetMasterVolume(vol, ref ctx); if (vol > 0) sv.SetMute(false, ref ctx); }
      if (mute.HasValue) sv.SetMute(mute.Value, ref ctx);
    });
  }

  delegate void SessionVisitor(IAudioSessionControl2 s, uint pid);

  static void ForEachSession(SessionVisitor visit) {
    var en = Enumerator();
    var dev = DefaultDevice(en);
    var mgr = Activate<IAudioSessionManager2>(dev, new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"));
    IAudioSessionEnumerator list;
    mgr.GetSessionEnumerator(out list);
    int n;
    list.GetCount(out n);
    for (int i = 0; i < n; i++) {
      object o;
      list.GetSession(i, out o);
      var s = o as IAudioSessionControl2;
      if (s != null) {
        int state;
        s.GetState(out state);
        if (state != 2 /* expired */) {
          uint pid;
          s.GetProcessId(out pid);
          visit(s, pid);
        }
      }
      if (o != null) Marshal.ReleaseComObject(o);
    }
    Release(list, mgr, dev, en);
  }

  public static string StateJson() {
    var en = Enumerator();
    var dev = DefaultDevice(en);
    var ep = Endpoint(dev);
    float vol; bool mute; string defId;
    ep.GetMasterVolumeLevelScalar(out vol);
    ep.GetMute(out mute);
    dev.GetId(out defId);

    var sb = new StringBuilder("{\"type\":\"audio\",\"vol\":");
    sb.Append(Program.Num3(vol)).Append(",\"mute\":").Append(mute ? "true" : "false");
    sb.Append(",\"device\":").Append(Program.Str(defId));

    // Output devices.
    sb.Append(",\"devices\":[");
    IMMDeviceCollection coll;
    en.EnumAudioEndpoints(EDataFlow.Render, 1 /* active */, out coll);
    int count;
    coll.GetCount(out count);
    for (int i = 0; i < count; i++) {
      IMMDevice d;
      coll.Item(i, out d);
      string id;
      d.GetId(out id);
      if (i > 0) sb.Append(',');
      sb.Append("{\"id\":").Append(Program.Str(id)).Append(",\"name\":").Append(Program.Str(FriendlyName(d))).Append('}');
      Marshal.ReleaseComObject(d);
    }
    sb.Append(']');
    Release(coll, ep, dev, en);

    // Apps playing on the default device, one entry per process.
    var seen = new HashSet<uint>();
    var apps = new List<string>();
    ForEachSession(delegate (IAudioSessionControl2 s, uint pid) {
      if (!seen.Add(pid)) return;
      var sv = s as ISimpleAudioVolume;
      if (sv == null) return;
      float v; bool m;
      sv.GetMasterVolume(out v);
      sv.GetMute(out m);
      bool system = s.IsSystemSoundsSession() == 0;
      string name = system ? "System sounds" : AppName(pid);
      if (name == null) return;
      apps.Add("{\"pid\":" + pid + ",\"name\":" + Program.Str(name) + ",\"vol\":" + Program.Num3(v) + ",\"mute\":" + (m ? "true" : "false") + "}");
    });
    sb.Append(",\"apps\":[").Append(string.Join(",", apps)).Append("]}");
    return sb.ToString();
  }

  static string AppName(uint pid) {
    string n;
    if (names.TryGetValue(pid, out n)) return n;
    try {
      using (var p = Process.GetProcessById((int)pid)) {
        n = p.ProcessName;
        try {
          string desc = p.MainModule.FileVersionInfo.FileDescription;
          if (!string.IsNullOrEmpty(desc)) n = desc.Trim();
        } catch (Exception) { /* protected or 32-bit process: keep the exe name */ }
      }
    } catch (Exception) { n = null; }
    if (n != null) names[pid] = n;
    return n;
  }

  static string FriendlyName(IMMDevice d) {
    IPropertyStore store;
    d.OpenPropertyStore(0 /* STGM_READ */, out store);
    var key = new PROPERTYKEY { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
    PROPVARIANT pv;
    store.GetValue(ref key, out pv);
    string name = pv.vt == 31 /* VT_LPWSTR */ ? Marshal.PtrToStringUni(pv.p) : "Speakers";
    PropVariantClear(ref pv);
    Marshal.ReleaseComObject(store);
    return name;
  }

  static void Release(params object[] objs) {
    foreach (var o in objs) if (o != null && Marshal.IsComObject(o)) Marshal.ReleaseComObject(o);
  }

  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PROPVARIANT pv);
}

enum EDataFlow { Render = 0, Capture = 1, All = 2 }
enum ERole { Console = 0, Multimedia = 1, Communications = 2 }

[StructLayout(LayoutKind.Sequential)]
struct PROPERTYKEY { public Guid fmtid; public int pid; }

[StructLayout(LayoutKind.Explicit, Size = 24)]
struct PROPVARIANT {
  [FieldOffset(0)] public short vt;
  [FieldOffset(8)] public IntPtr p;
}

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  void EnumAudioEndpoints(EDataFlow flow, int stateMask, out IMMDeviceCollection devices);
  void GetDefaultAudioEndpoint(EDataFlow flow, ERole role, out IMMDevice device);
  void GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
  void RegisterEndpointNotificationCallback(IntPtr client);
  void UnregisterEndpointNotificationCallback(IntPtr client);
}

[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceCollection {
  void GetCount(out int count);
  void Item(int index, out IMMDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  void Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
  void OpenPropertyStore(int access, out IPropertyStore store);
  void GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
  void GetState(out int state);
}

[ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore {
  void GetCount(out int count);
  void GetAt(int index, out PROPERTYKEY key);
  void GetValue(ref PROPERTYKEY key, out PROPVARIANT value);
  void SetValue(ref PROPERTYKEY key, ref PROPVARIANT value);
  void Commit();
}

[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  void RegisterControlChangeNotify(IntPtr notify);
  void UnregisterControlChangeNotify(IntPtr notify);
  void GetChannelCount(out uint count);
  void SetMasterVolumeLevel(float db, ref Guid ctx);
  void SetMasterVolumeLevelScalar(float level, ref Guid ctx);
  void GetMasterVolumeLevel(out float db);
  void GetMasterVolumeLevelScalar(out float level);
  void SetChannelVolumeLevel(uint ch, float db, ref Guid ctx);
  void SetChannelVolumeLevelScalar(uint ch, float level, ref Guid ctx);
  void GetChannelVolumeLevel(uint ch, out float db);
  void GetChannelVolumeLevelScalar(uint ch, out float level);
  void SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
  void GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}

[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 {
  void GetAudioSessionControl(IntPtr sessionGuid, int flags, out IntPtr control);
  void GetSimpleAudioVolume(IntPtr sessionGuid, int flags, out IntPtr volume);
  void GetSessionEnumerator(out IAudioSessionEnumerator list);
  void RegisterSessionNotification(IntPtr notify);
  void UnregisterSessionNotification(IntPtr notify);
  void RegisterDuckNotification([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr notify);
  void UnregisterDuckNotification(IntPtr notify);
}

[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator {
  void GetCount(out int count);
  void GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
}

[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 {
  // IAudioSessionControl
  void GetState(out int state);
  void GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
  void SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid ctx);
  void GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
  void SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid ctx);
  void GetGroupingParam(out Guid group);
  void SetGroupingParam(ref Guid group, ref Guid ctx);
  void RegisterAudioSessionNotification(IntPtr notify);
  void UnregisterAudioSessionNotification(IntPtr notify);
  // IAudioSessionControl2
  void GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
  void GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
  void GetProcessId(out uint pid);
  [PreserveSig] int IsSystemSoundsSession();
  void SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
}

[ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISimpleAudioVolume {
  void SetMasterVolume(float level, ref Guid ctx);
  void GetMasterVolume(out float level);
  void SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
  void GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}

// Undocumented but stable since Windows 7; how Windows' own sound panel and
// tools like EarTrumpet switch the default device.
[ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPolicyConfig {
  [PreserveSig] int GetMixFormat(IntPtr a, IntPtr b);
  [PreserveSig] int GetDeviceFormat(IntPtr a, int b, IntPtr c);
  [PreserveSig] int ResetDeviceFormat(IntPtr a);
  [PreserveSig] int SetDeviceFormat(IntPtr a, IntPtr b, IntPtr c);
  [PreserveSig] int GetProcessingPeriod(IntPtr a, int b, IntPtr c, IntPtr d);
  [PreserveSig] int SetProcessingPeriod(IntPtr a, IntPtr b);
  [PreserveSig] int GetShareMode(IntPtr a, IntPtr b);
  [PreserveSig] int SetShareMode(IntPtr a, IntPtr b);
  [PreserveSig] int GetPropertyValue(IntPtr a, IntPtr b, IntPtr c);
  [PreserveSig] int SetPropertyValue(IntPtr a, IntPtr b, IntPtr c);
  void SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, ERole role);
  [PreserveSig] int SetEndpointVisibility(IntPtr a, int b);
}

// ---- built-in screen (WMI) ----------------------------------------------------

static class Builtin {
  // 0..100, or -1 when there is no built-in screen that WMI can drive.
  public static int Get() {
    try {
      using (var s = new ManagementObjectSearcher(new ManagementScope(@"root\WMI"), new SelectQuery("WmiMonitorBrightness")))
        foreach (ManagementObject o in s.Get()) return Convert.ToInt32(o["CurrentBrightness"]);
    } catch (Exception) { }
    return -1;
  }

  static ManagementObject methods;

  // Finding the object takes longer than the call itself, so it is kept.
  static ManagementObject Methods() {
    if (methods == null)
      using (var s = new ManagementObjectSearcher(new ManagementScope(@"root\WMI"), new SelectQuery("WmiMonitorBrightnessMethods")))
        foreach (ManagementObject o in s.Get()) { methods = o; break; }
    return methods;
  }

  public static void Warm() { try { Methods(); } catch (Exception) { } }

  // The driver's own call (\\.\LCD) is faster still, but Windows does not
  // notice it: its slider and keys then work from a stale level.
  public static void Set(int v) {
    for (int attempt = 0; ; attempt++) {
      var m = Methods();
      if (m == null) return;
      try { m.InvokeMethod("WmiSetBrightness", new object[] { (uint)0, (byte)v }); return; }
      catch (Exception) { methods = null; if (attempt > 0) throw; } // the screen came back as a new object
    }
  }
}

// Sets brightness on its own thread, always the newest value for each screen.
static class Dimmer {
  static readonly Dictionary<string, int> want = new Dictionary<string, int>();
  static readonly AutoResetEvent wake = new AutoResetEvent(false);

  public static void Start() {
    var t = new Thread(Loop);
    t.IsBackground = true;
    t.Priority = ThreadPriority.AboveNormal;
    t.Start();
  }

  public static void Post(string cmd) {
    int cut = cmd.LastIndexOf(' ');
    int v = (int)Math.Round(Math.Max(0, Math.Min(100, Program.ParseNum(cmd.Substring(cut + 1)))));
    lock (want) want[cmd.Substring(0, cut)] = v;
    wake.Set();
  }

  static void Loop() {
    Builtin.Warm();
    while (true) {
      wake.WaitOne();
      KeyValuePair<string, int>[] now;
      lock (want) { now = new List<KeyValuePair<string, int>>(want).ToArray(); want.Clear(); }
      foreach (var w in now) {
        string target = w.Key;
        int v = w.Value;
        Program.SafeRun(delegate () {
          if (target == "bright") Builtin.Set(v);
          else Monitors.Set((int)Program.ParseNum(target.Substring(4)), v);
        });
      }
    }
  }
}

// ---- external monitors (DDC/CI) ------------------------------------------------

static class Monitors {
  class Mon { public IntPtr h; public string name; public uint min, max, cur; }
  static readonly List<Mon> list = new List<Mon>();
  static readonly List<PHYSICAL_MONITOR[]> held = new List<PHYSICAL_MONITOR[]>();

  [MethodImpl(MethodImplOptions.Synchronized)]
  public static void Refresh() {
    Release();
    var hmons = new List<IntPtr>();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate (IntPtr h, IntPtr dc, ref RECT r, IntPtr d) { hmons.Add(h); return true; }, IntPtr.Zero);
    foreach (var hm in hmons) {
      uint n;
      if (!GetNumberOfPhysicalMonitorsFromHMONITOR(hm, out n) || n == 0) continue;
      var arr = new PHYSICAL_MONITOR[n];
      if (!GetPhysicalMonitorsFromHMONITOR(hm, n, arr)) continue;
      held.Add(arr);
      foreach (var pm in arr) {
        uint min, cur, max;
        // The laptop's own panel does not answer DDC/CI; WMI covers it.
        if (!GetMonitorBrightness(pm.h, out min, out cur, out max) || max <= min) continue;
        var desc = string.IsNullOrEmpty(pm.desc) || pm.desc.StartsWith("Generic") ? "Monitor " + (list.Count + 1) : pm.desc;
        list.Add(new Mon { h = pm.h, name = desc, min = min, max = max, cur = cur });
      }
    }
  }

  [MethodImpl(MethodImplOptions.Synchronized)]
  public static string Json() {
    var parts = new List<string>();
    for (int i = 0; i < list.Count; i++) {
      var m = list[i];
      int pct = (int)Math.Round(100.0 * (m.cur - m.min) / (m.max - m.min));
      parts.Add("{\"id\":" + i + ",\"name\":" + Program.Str(m.name) + ",\"value\":" + pct + "}");
    }
    return "[" + string.Join(",", parts) + "]";
  }

  [MethodImpl(MethodImplOptions.Synchronized)]
  public static void Set(int index, int pct) {
    if (index < 0 || index >= list.Count) return;
    var m = list[index];
    uint v = (uint)(m.min + Math.Round((m.max - m.min) * pct / 100.0));
    if (SetMonitorBrightness(m.h, v)) m.cur = v;
  }

  [MethodImpl(MethodImplOptions.Synchronized)]
  public static void Release() {
    foreach (var arr in held) DestroyPhysicalMonitors((uint)arr.Length, arr);
    held.Clear();
    list.Clear();
  }

  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct PHYSICAL_MONITOR { public IntPtr h; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string desc; }
  delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdc, ref RECT rect, IntPtr data);

  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorEnumProc proc, IntPtr data);
  [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr hMonitor, out uint count);
  [DllImport("dxva2.dll")] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr hMonitor, uint size, [Out] PHYSICAL_MONITOR[] arr);
  [DllImport("dxva2.dll")] static extern bool GetMonitorBrightness(IntPtr h, out uint min, out uint cur, out uint max);
  [DllImport("dxva2.dll")] static extern bool SetMonitorBrightness(IntPtr h, uint value);
  [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitors(uint size, PHYSICAL_MONITOR[] arr);
}

// ---- radios and Bluetooth devices (WinRT) -------------------------------------

static class Radios {
  static bool asked = false;

  static Radio Find(RadioKind kind) {
    foreach (var r in Program.Await(Radio.GetRadiosAsync())) if (r.Kind == kind) return r;
    return null;
  }

  public static int Get(RadioKind kind) {
    var r = Find(kind);
    if (r == null) return -1;
    return r.State == RadioState.On ? 1 : 0;
  }

  public static void Set(RadioKind kind, bool on) {
    if (!asked) { Program.Await(Radio.RequestAccessAsync()); asked = true; }
    var r = Find(kind);
    if (r == null) return;
    var status = Program.Await(r.SetStateAsync(on ? RadioState.On : RadioState.Off));
    if (status != RadioAccessStatus.Allowed) throw new InvalidOperationException("radio access " + status);
  }
}

static class Wlan {
  public static void Scan() {
    uint version;
    IntPtr h, list;
    if (WlanOpenHandle(2, IntPtr.Zero, out version, out h) != 0) return;
    try {
      if (WlanEnumInterfaces(h, IntPtr.Zero, out list) != 0) return;
      try {
        // WLAN_INTERFACE_INFO_LIST: count, index, then 532-byte entries that start with the GUID.
        int n = Marshal.ReadInt32(list);
        for (int i = 0; i < n; i++) {
          var id = (Guid)Marshal.PtrToStructure(new IntPtr(list.ToInt64() + 8 + i * 532), typeof(Guid));
          uint r = WlanScan(h, ref id, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
          if (r != 0) throw new InvalidOperationException("Wi-Fi scan error " + r);
        }
      } finally { WlanFreeMemory(list); }
    } finally { WlanCloseHandle(h, IntPtr.Zero); }
  }

  [DllImport("wlanapi.dll")] static extern uint WlanOpenHandle(uint version, IntPtr reserved, out uint negotiated, out IntPtr handle);
  [DllImport("wlanapi.dll")] static extern uint WlanCloseHandle(IntPtr handle, IntPtr reserved);
  [DllImport("wlanapi.dll")] static extern uint WlanEnumInterfaces(IntPtr handle, IntPtr reserved, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern uint WlanScan(IntPtr handle, ref Guid iface, IntPtr ssid, IntPtr ie, IntPtr reserved);
  [DllImport("wlanapi.dll")] static extern void WlanFreeMemory(IntPtr p);
}

static class Bt {
  // Paired devices from Windows' own list. Asking for association endpoints
  // instead starts a radio scan that takes up to 30 s.
  public static string Json() {
    var seen = new Dictionary<string, bool>();
    var order = new List<string>();
    foreach (var d in Program.Await(DeviceInformation.FindAllAsync(BluetoothDevice.GetDeviceSelectorFromPairingState(true)))) {
      try {
        using (var b = Program.Await(BluetoothDevice.FromIdAsync(d.Id)))
          if (b != null) Add(seen, order, d.Name, b.ConnectionStatus == BluetoothConnectionStatus.Connected);
      } catch (Exception) { Add(seen, order, d.Name, false); }
    }
    foreach (var d in Program.Await(DeviceInformation.FindAllAsync(BluetoothLEDevice.GetDeviceSelectorFromPairingState(true)))) {
      try {
        using (var b = Program.Await(BluetoothLEDevice.FromIdAsync(d.Id)))
          if (b != null) Add(seen, order, d.Name, b.ConnectionStatus == BluetoothConnectionStatus.Connected);
      } catch (Exception) { Add(seen, order, d.Name, false); }
    }
    var parts = new List<string>();
    foreach (var name in order) parts.Add("{\"name\":" + Program.Str(name) + ",\"connected\":" + (seen[name] ? "true" : "false") + "}");
    return "[" + string.Join(",", parts) + "]";
  }

  // Dual-mode devices show up in both lists; connected on either counts.
  static void Add(Dictionary<string, bool> seen, List<string> order, string name, bool connected) {
    if (string.IsNullOrEmpty(name)) return;
    if (!seen.ContainsKey(name)) { order.Add(name); seen[name] = connected; }
    else if (connected) seen[name] = true;
  }
}

// ---- power mode (the slider in Settings > Power) -------------------------------

static class Power {
  static readonly Guid Efficiency = new Guid("961cc777-2547-4f9d-8174-7d86181b8a7a");
  static readonly Guid Balanced = Guid.Empty;
  static readonly Guid Performance = new Guid("ded574b5-45a0-4f42-8737-46345c09c238");

  public static string Get() {
    try {
      Guid g;
      if (PowerGetEffectiveOverlayScheme(out g) != 0) return null;
      if (g == Efficiency) return "efficiency";
      if (g == Performance) return "performance";
      return "balanced";
    } catch (EntryPointNotFoundException) { return null; }
  }

  public static void Set(string mode) {
    Guid g = mode == "efficiency" ? Efficiency : (mode == "performance" ? Performance : Balanced);
    uint r = PowerSetActiveOverlayScheme(g);
    if (r != 0) throw new InvalidOperationException("power mode error " + r);
  }

  [DllImport("powrprof.dll")] static extern uint PowerGetEffectiveOverlayScheme(out Guid g);
  [DllImport("powrprof.dll")] static extern uint PowerSetActiveOverlayScheme(Guid g);
}

// ---- night light, light/dark, hotspot -------------------------------------------

// Windows has no API for night light. Its state is a small record in the
// registry that Windows watches; this writes it as Settings does.
static class Night {
  const string KeyPath = @"Software\Microsoft\Windows\CurrentVersion\CloudStore\Store\DefaultAccount\Current\default$windows.data.bluelightreduction.bluelightreductionstate\windows.data.bluelightreduction.bluelightreductionstate";

  static byte[] Read() {
    using (var k = Registry.CurrentUser.OpenSubKey(KeyPath)) return k == null ? null : k.GetValue("Data") as byte[];
  }

  // The layout this code knows: byte 18 is the length of the inner record,
  // 0x13 when off and 0x15 when on (two more bytes, 10 00, at 23).
  static bool Known(byte[] d) {
    if (d == null || d.Length < 40 || d[0] != 0x43 || d[1] != 0x42 || d[19] != 0x43 || d[20] != 0x42) return false;
    return d[18] == 0x13 || (d[18] == 0x15 && d[23] == 0x10 && d[24] == 0);
  }

  public static bool? Get() {
    var d = Read();
    if (!Known(d)) return null;
    return d[18] == 0x15;
  }

  public static void Set(bool on) {
    var d = Read();
    if (!Known(d) || (d[18] == 0x15) == on) return;
    var b = new List<byte>(d);
    if (on) b.InsertRange(23, new byte[] { 0x10, 0 });
    else b.RemoveRange(23, 2);
    b[18] = (byte)(on ? 0x15 : 0x13);
    // Bytes 10-14: when it changed, Unix seconds, 7 bits per byte. Windows
    // ignores a record that is not newer than its own.
    long t = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds;
    for (int i = 10; i < 15; i++) { b[i] = (byte)((t & 0x7f) | (i < 14 ? 0x80 : 0)); t >>= 7; }
    using (var k = Registry.CurrentUser.OpenSubKey(KeyPath, true)) k.SetValue("Data", b.ToArray(), RegistryValueKind.Binary);
  }
}

static class Theme {
  const string KeyPath = @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";

  // The taskbar's theme, which is the one the panel follows.
  public static bool? IsDark() {
    using (var k = Registry.CurrentUser.OpenSubKey(KeyPath)) {
      object v = k == null ? null : k.GetValue("SystemUsesLightTheme");
      return v is int && (int)v == 0;
    }
  }

  public static void Set(bool dark) {
    using (var k = Registry.CurrentUser.CreateSubKey(KeyPath)) {
      k.SetValue("AppsUseLightTheme", dark ? 0 : 1, RegistryValueKind.DWord);
      k.SetValue("SystemUsesLightTheme", dark ? 0 : 1, RegistryValueKind.DWord);
    }
    // Tell every window. Off the command thread: a slow app can take its time.
    ThreadPool.QueueUserWorkItem(delegate {
      IntPtr r;
      SendMessageTimeout((IntPtr)0xffff, 0x1A /* WM_SETTINGCHANGE */, IntPtr.Zero, "ImmersiveColorSet", 2 /* skip hung windows */, 200, out r);
    });
  }

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, string l, uint flags, uint ms, out IntPtr result);
}

static class Hotspot {
  static NetworkOperatorTetheringManager Manager() {
    var p = NetworkInformation.GetInternetConnectionProfile();
    if (p == null || NetworkOperatorTetheringManager.GetTetheringCapabilityFromConnectionProfile(p) != TetheringCapability.Enabled) return null;
    return NetworkOperatorTetheringManager.CreateFromConnectionProfile(p);
  }

  // False while it is switching. `on` is null when there is nothing to share.
  public static bool Get(out bool? on) {
    on = null;
    var m = Manager();
    if (m == null) return true;
    var s = m.TetheringOperationalState;
    if (s == TetheringOperationalState.InTransition) return false;
    on = s == TetheringOperationalState.On;
    return true;
  }

  public static void Set(bool on) {
    var m = Manager();
    if (m == null) return;
    var r = Program.Await(on ? m.StartTetheringAsync() : m.StopTetheringAsync(), 20000);
    if (r.Status != TetheringOperationStatus.Success) throw new InvalidOperationException("hotspot " + r.Status);
  }
}

// ---- clicks anywhere on the screen ---------------------------------------------

// Polls the buttons on its own thread, only while the panel is open, so slow
// commands never delay it. No hook: nothing here can slow the mouse down.
static class Mouse {
  static volatile bool on = false;
  static Thread thread;

  public static void Watch(bool want) {
    on = want;
    if (!want || (thread != null && thread.IsAlive)) return;
    thread = new Thread(Loop);
    thread.IsBackground = true;
    thread.Start();
  }

  static void Loop() {
    Down(); // forget clicks from before
    bool was = true;
    while (on) {
      bool now = Down();
      if (now && !was) Program.Write("{\"type\":\"down\"}");
      was = now;
      Thread.Sleep(10);
    }
  }

  // Held now, or pressed since the last call (a click shorter than one poll).
  static bool Down() {
    bool any = false;
    foreach (int vk in new[] { 1, 2, 4 }) if ((GetAsyncKeyState(vk) & 0x8001) != 0) any = true;
    return any;
  }

  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
}

// ---- media keys ---------------------------------------------------------------

static class Keys {
  public static void Media(string which) {
    byte vk = which == "next" ? (byte)0xB0 : (which == "prev" ? (byte)0xB1 : (byte)0xB3);
    keybd_event(vk, 0, 1 /* extended */, UIntPtr.Zero);
    keybd_event(vk, 0, 1 | 2 /* key up */, UIntPtr.Zero);
  }

  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
