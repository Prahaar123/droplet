// ccd.exe: droplet's Windows helper. Reads one command per line on stdin and
// writes one JSON object per line on stdout. Compiled on first run with the
// C# 5 compiler that ships with Windows (see helper/index.js), so: no string
// interpolation, no ?. , no expression-bodied members, no out var.
//
// Covers: master and per-app volume, the default output device, built-in
// screen brightness (WMI), external monitor brightness (DDC/CI), the Wi-Fi and
// Bluetooth radios, joining Wi-Fi networks, Bluetooth devices, the power mode,
// the taskbar and media keys. Also reports {"type":"event"} when Wi-Fi or a
// Bluetooth device connects or disconnects.
//
// stdin commands:
//   watch 1|0              poll the audio state every 400 ms while 1
//   mouse 1|0              report mouse-downs anywhere ({"type":"down"}) while 1
//   refresh                send every state once (audio, display, radios, bt, power)
//   vol <0..1>             master volume       mute 1|0
//   appvol <pid> <0..1>    an app's volume     appmute <pid> 1|0
//   device <endpoint id>   make it the default output for every role
//   bright <0..100>        built-in screen     mon <index> <0..100>
//   scan                   look for Wi-Fi networks
//   wifi join <ssid hex> [password, base64 of UTF-8]
//   wifi leave   wifi forget <ssid hex>
//   radio wifi|bt 1|0
//   bt scan 1|0   bt pair|connect|disconnect|remove <address>
//   bt yes [pin]   bt no   answer to a pairing question ({"type":"btask"})
//   taskbar                where it is and whether it hides
//   wina 1|0               take Win+A while 1 ({"type":"wina"})
//   hotspot 1|0
//   night 1|0   dark 1|0   not in the Store edition (compiled with STORE)
//   startup [1|0]          only there: Windows' startup task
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
  public static bool Watching { get { return watching; } }

  [MTAThread]
  static int Main(string[] args) {
    Console.OutputEncoding = new UTF8Encoding(false);
    // For building island's side: ccd.exe --test-event wifi|bt <name> 1|0
    // sends that one message, as if it had happened, and says how it went.
    if (args.Length == 4 && args[0] == "--test-event") {
      Console.WriteLine(Island.Send(args[1] == "bt" ? "bt" : "wifi", args[2], args[3] == "1"));
      return 0;
    }
    Console.InputEncoding = new UTF8Encoding(false);
    var queue = new BlockingCollection<string>();
    var reader = new Thread(delegate () {
      string line;
      while ((line = Console.ReadLine()) != null) {
        line = line.Trim();
        // Brightness has its own thread: the audio polling never holds it up.
        if (line.StartsWith("bright ") || line.StartsWith("mon ")) Dimmer.Post(line);
        // Dragnote's corner is off until this is answered.
        else if (line.StartsWith("full ")) SafeRun(delegate () { Full.Answer(line); });
        // The keyboard can't wait for the audio either, nor this thread for another app.
        else if (line.StartsWith("focus ") || line.StartsWith("unfocus ")) { string l = line; Background(delegate () { Front.Do(l); }); }
        // Save to Rough. Only now, for this one press, is the clipboard looked at.
        else if (line.StartsWith("clip ")) { string id = line.Substring(5); Background(delegate () { Program.Write(Clip.Json(id)); }); }
        else queue.Add(line);
      }
      queue.CompleteAdding();
      Thread.Sleep(5000); // droplet is gone; so are we, even if something hangs
      Environment.Exit(0);
    });
    reader.IsBackground = true;
    reader.Start();
    Dimmer.Start();
    Background(Front.Warm);
#if !STORE
    SafeRun(Night.Start);
#endif
    SafeRun(Wlan.Start);
    SafeRun(delegate () { Events.Wifi(Wlan.Current()); });
    Background(Bt.Start);
    Background(Radios.Start);
    SafeRun(SendTaskbar);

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
    SafeRun(Wlan.Undo);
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
    if (p[0] == "wifi" || p[0] == "bt") return cmd; // these are steps, not values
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
#if STORE
        Background(Startup.Send);
#else
        SafeRun(SendToggles);
#endif
        Background(SendHotspot);
        SafeRun(SendRadios);
        SafeRun(Wlan.Send);
        SafeRun(delegate () { Monitors.Refresh(); SendDisplay(); });
        SafeRun(Bt.Send);
        SafeRun(SendTaskbar);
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
#if STORE
      case "startup": Background(delegate () { if (p.Length > 1) Startup.Set(Flag(p, 1)); Startup.Send(); }); break;
#else
      case "night": Night.Set(Flag(p, 1)); SendToggles(); break;
      case "dark": Theme.Set(Flag(p, 1)); SendToggles(); break;
#endif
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
      case "wifi": {
        string what = p.Length > 1 ? p[1] : "", rest = p.Length > 2 ? p[2] : "";
        if (what == "leave") Wlan.Leave();
        else if (what == "forget") Wlan.Forget(rest);
        else if (what == "join") {
          var a = rest.Split(' ');
          string key = a.Length > 1 ? Encoding.UTF8.GetString(Convert.FromBase64String(a[1])) : null;
          Background(delegate () { Wlan.Join(a[0], key); });
        }
        break;
      }
      case "bt": {
        string what = p.Length > 1 ? p[1] : "", rest = p.Length > 2 ? p[2] : "";
        switch (what) {
          case "scan": Background(delegate () { Bt.Scan(rest == "1"); }); break;
          case "connect": Background(delegate () { Bt.Link(rest, true); }); break;
          case "disconnect": Background(delegate () { Bt.Link(rest, false); }); break;
          case "pair": Background(delegate () { Bt.Pair(rest); }); break;
          case "remove": Background(delegate () { Bt.Remove(rest); }); break;
          case "yes": Bt.Answer(true, rest.Length > 0 ? rest : null); break;
          case "no": Bt.Answer(false, null); break;
        }
        break;
      }
      case "taskbar": SendTaskbar(); break;
      case "wina": WinA.Watch(Flag(p, 1)); break;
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

  public static void Background(Action a) { ThreadPool.QueueUserWorkItem(delegate { SafeRun(a); }); }

  static string Bool(bool? b) { return b.HasValue ? (b.Value ? "true" : "false") : "null"; }

#if !STORE
  public static void SendToggles() {
    Write("{\"type\":\"toggles\",\"night\":" + Bool(Night.Get()) + ",\"dark\":" + Bool(Theme.IsDark()) + "}");
  }
#endif

  // Nothing while it is still switching; the end of Set reports.
  static void SendHotspot() {
    bool? on = null;
    try { if (!Hotspot.Get(out on)) return; } catch (Exception) { }
    Write("{\"type\":\"hotspot\",\"on\":" + Bool(on) + "}");
  }

  static void SendTaskbar() {
    string json = Taskbar.Json();
    if (json != null) Write(json);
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
      sb.Append("{\"id\":").Append(Program.Str(id)).Append(",\"name\":").Append(Program.Str(FriendlyName(d))).Append(",\"bt\":").Append(IsBluetooth(id, d) ? "true" : "false").Append('}');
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

  // Asked once per device: the audio state is read several times a second.
  static readonly Dictionary<string, bool> bluetooth = new Dictionary<string, bool>();
  static bool IsBluetooth(string id, IMMDevice d) {
    bool bt;
    if (!bluetooth.TryGetValue(id, out bt)) bluetooth[id] = bt = BtAudio.Can(BtAudio.ContainerOf(d));
    return bt;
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
  static readonly List<Radio> watched = new List<Radio>(); // kept, or they stop reporting

  // Switched off here, in Windows or with airplane mode: every link has ended.
  public static void Start() {
    foreach (var r in Program.Await(Radio.GetRadiosAsync())) {
      if (r.Kind != RadioKind.WiFi && r.Kind != RadioKind.Bluetooth) continue;
      watched.Add(r);
      r.StateChanged += delegate (Radio s, object e) {
        if (s.State == RadioState.On || s.State == RadioState.Unknown) return;
        if (s.Kind == RadioKind.WiFi) Events.RadioOff("wifi"); else Bt.RadioOff();
      };
    }
  }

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

// Wi-Fi through the Native Wifi API: the list, joining, leaving and forgetting.
// Networks are named by the hex of their SSID, which can be any 32 bytes.
// A password is only ever in memory and in the profile given to Windows; no
// message or error text here may contain it.
static class Wlan {
  const uint ACM = 8; // auto-configuration notifications
  static IntPtr handle = IntPtr.Zero;
  static Guid iface;
  static bool hasIface;
  static WLAN_NOTIFICATION_CALLBACK callback; // kept, or the GC would free it
  static readonly object gate = new object();
  static readonly AutoResetEvent changed = new AutoResetEvent(false);
  // The attempt that is running.
  static string joining;  // its SSID in hex
  static int attempt;
  static uint reason;
  static readonly ManualResetEvent done = new ManualResetEvent(false);
  static readonly object turn = new object(); // one attempt at a time
  static Action undo; // takes back the profile of an attempt that did not work

  class Net { public string id, ssid, profile; public int signal, auth, cipher; public bool secure, saved, current; }

  public static void Start() {
    if (Open()) Program.Background(Loop);
  }

  static bool Open() {
    lock (gate) {
      if (handle == IntPtr.Zero) {
        uint v;
        if (WlanOpenHandle(2, IntPtr.Zero, out v, out handle) != 0) { handle = IntPtr.Zero; return false; }
        callback = Notified;
        uint prev;
        WlanRegisterNotification(handle, ACM, false, callback, IntPtr.Zero, IntPtr.Zero, out prev);
      }
      IntPtr list;
      hasIface = false;
      if (WlanEnumInterfaces(handle, IntPtr.Zero, out list) != 0) return true;
      // WLAN_INTERFACE_INFO_LIST: count, index, then entries that start with the GUID.
      if (Marshal.ReadInt32(list) > 0) { iface = (Guid)Marshal.PtrToStructure(At(list, 8), typeof(Guid)); hasIface = true; }
      WlanFreeMemory(list);
      return true;
    }
  }

  // Runs on Windows' thread: only take notes, and tell Events, which does not wait.
  static void Notified(IntPtr data, IntPtr ctx) {
    try {
      if (Marshal.ReadInt32(data) != ACM) return;
      int code = Marshal.ReadInt32(data, 4);
      if ((code == 10 || code == 11) && Marshal.ReadInt32(data, 24) >= 564) { // connected or failed
        IntPtr p = Marshal.ReadIntPtr(data, 32);
        string id = Ssid(At(p, 516));
        lock (gate) if (joining != null && id == joining) { reason = (uint)Marshal.ReadInt32(p, 560); done.Set(); }
      }
      if ((code == 10 || code == 20 || code == 21) && hasIface && (Guid)Marshal.PtrToStructure(At(data, 8), typeof(Guid)) == iface && Marshal.ReadInt32(data, 24) >= 564) {
        IntPtr p = Marshal.ReadIntPtr(data, 32);
        // 20, "disconnecting": Windows ends the link itself, because it was asked
        // to or the radio goes off, and says so half a second before it is done
        // (measured). A link that is lost is just gone: 21. The notification's
        // own reason code is always 0 here, and the WLAN-AutoConfig log, which
        // has the real one, is up to a second late.
        // Not while droplet joins another network: then that is the news.
        if (code == 20) { bool other; lock (gate) other = joining != null; if (!other) Events.Wifi(null, true); }
        else if (code == 21) Events.Wifi(null);
        else if (Marshal.ReadInt32(p, 560) == 0) Events.Wifi(Name(Ssid(At(p, 516))));
      }
      if (code == 13 || code == 14) adapters = true;
      // scan done, scan failed, connected, failed, adapter came or went, profiles changed, disconnected
      if (code == 7 || code == 8 || code == 10 || code == 11 || code == 13 || code == 14 || code == 15 || code == 21) changed.Set();
    } catch (Exception) { }
  }

  static volatile bool adapters;

  // For the panel's list.
  static void Loop() {
    while (true) {
      changed.WaitOne();
      Thread.Sleep(120); // they come in bursts
      changed.Reset();
      bool look = adapters;
      adapters = false;
      // Connecting was told by Notified. An adapter that came or went may not say so.
      Program.SafeRun(delegate () { Open(); if (look) Events.Wifi(Current()); });
      if (Program.Watching) Program.SafeRun(Send);
    }
  }

  // The connected network's name, null when there is none.
  public static string Current() {
    string id, ssid; int signal;
    return Now(out id, out ssid, out signal) ? ssid : null;
  }

  static bool Now(out string id, out string ssid, out int signal) {
    id = ssid = null; signal = 0;
    int size; IntPtr p;
    if (!hasIface || WlanQueryInterface(handle, ref iface, 7 /* current connection */, IntPtr.Zero, out size, out p, IntPtr.Zero) != 0) return false;
    try {
      if (Marshal.ReadInt32(p) != 1 /* connected */) return false;
      id = Ssid(At(p, 520)); ssid = Name(id); signal = Marshal.ReadInt32(p, 576);
      return true;
    } finally { WlanFreeMemory(p); }
  }

  static List<Net> Networks(out bool denied) {
    denied = false;
    var nets = new List<Net>();
    IntPtr list;
    if (!hasIface) return nets;
    uint r = WlanGetAvailableNetworkList(handle, ref iface, 0, IntPtr.Zero, out list);
    if (r == 5) { denied = true; return nets; } // Windows 11 24H2 asks for location access
    if (r != 0) return nets;
    try {
      int n = Marshal.ReadInt32(list);
      for (int i = 0; i < n; i++) {
        IntPtr e = At(list, 8 + i * 628L); // WLAN_AVAILABLE_NETWORK
        int flags = Marshal.ReadInt32(e, 620);
        var net = new Net {
          profile = Marshal.PtrToStringUni(e), id = Ssid(At(e, 512)), signal = Marshal.ReadInt32(e, 604),
          secure = Marshal.ReadInt32(e, 608) != 0, auth = Marshal.ReadInt32(e, 612), cipher = Marshal.ReadInt32(e, 616),
          current = (flags & 1) != 0, saved = (flags & 2) != 0,
        };
        if (net.id.Length == 0) continue; // hidden
        net.ssid = Name(net.id);
        // The same name can be listed once per profile and per security type.
        int old = nets.FindIndex(delegate (Net x) { return x.id == net.id; });
        if (old < 0) nets.Add(net);
        else if (Rank(net) > Rank(nets[old])) nets[old] = net;
      }
    } finally { WlanFreeMemory(list); }
    nets.Sort(delegate (Net a, Net b) { return Rank(b).CompareTo(Rank(a)); });
    return nets;
  }

  static int Rank(Net n) { return (n.current ? 2000 : 0) + (n.saved ? 1000 : 0) + n.signal; }

  // "open", "key" (a password), "company" (802.1X: a user name, certificates) or
  // "other" (nothing this code can build a profile for).
  static string Kind(Net n) {
    switch (n.auth) {
      case 1: return n.secure ? "key" : "open"; // secured + open = WEP
      case 10: return "open"; // OWE: encrypted, but no password
      case 2: case 4: case 7: case 9: return "key";
      case 3: case 6: case 8: case 11: return "company";
      default: return "other";
    }
  }

  public static void Send() {
    if (!Open()) return;
    bool denied;
    var nets = Networks(out denied);
    string id, ssid; int signal;
    bool on = Now(out id, out ssid, out signal);
    var sb = new StringBuilder("{\"type\":\"wifi\",\"current\":");
    if (on) sb.Append("{\"id\":" + Program.Str(id) + ",\"ssid\":" + Program.Str(ssid) + ",\"signal\":" + signal + "}"); else sb.Append("null");
    sb.Append(",\"needsLocation\":" + (denied ? "true" : "false") + ",\"networks\":[");
    for (int i = 0; i < nets.Count && i < 30; i++) {
      var n = nets[i];
      if (i > 0) sb.Append(',');
      sb.Append("{\"id\":" + Program.Str(n.id) + ",\"ssid\":" + Program.Str(n.ssid) + ",\"signal\":" + n.signal);
      sb.Append(",\"kind\":\"" + Kind(n) + "\",\"saved\":" + (n.saved ? "true" : "false") + "}");
    }
    Program.Write(sb.Append("]}").ToString());
  }

  public static void Scan() {
    if (!Open() || !hasIface) return;
    uint r = WlanScan(handle, ref iface, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    // Radio off or busy: the list stays as it is.
    if (r != 0) Send();
  }

  // Joins a network. `key` is null for a saved or open one. Blocks until it
  // worked or not, so it runs in the background; a newer attempt replaces it.
  public static void Join(string id, string key) {
    int mine;
    lock (gate) { mine = ++attempt; done.Set(); } // the one before gives up and cleans up first
    lock (turn) {
      lock (gate) if (mine != attempt) return;
      try { Try(mine, id, key); } finally { Undo(); }
    }
  }

  // Also when the app quits halfway: a wrong password must not stay behind.
  public static void Undo() {
    Action a;
    lock (gate) { a = undo; undo = null; }
    if (a != null) a();
  }

  static void Try(int mine, string id, string key) {
    if (!Open() || !hasIface) return;
    bool denied;
    var net = Networks(out denied).Find(delegate (Net n) { return n.id == id; });
    if (net == null) { Joined(id, "failed", "gone"); return; }
    string kind = Kind(net);
    bool fresh = !net.saved || key != null;
    if (fresh && (kind == "company" || kind == "other" || (kind == "key" && key == null))) { Joined(id, "failed", "unsupported"); return; }

    lock (gate) { if (mine != attempt) return; joining = id; reason = 0; done.Reset(); }
    Joined(id, "connecting", null);
    string profile = net.saved ? net.profile : null;
    string before = null; // a saved profile whose password gets replaced
    if (fresh) {
      if (net.saved) before = GetProfile(profile); else profile = net.ssid;
      uint why;
      // A new network never overwrites a profile that happens to have its name.
      uint r = WlanSetProfile(handle, ref iface, 0, Xml(net, profile, key), null, net.saved, IntPtr.Zero, out why);
      if (r != 0) { Finish(mine, id, key != null && r != 183 ? "password" : "failed", r == 183 ? "name taken" : "profile " + why); return; }
      lock (gate) undo = delegate () {
        uint w;
        if (before != null) WlanSetProfile(handle, ref iface, 0, before, null, true, IntPtr.Zero, out w);
        else WlanDeleteProfile(handle, ref iface, profile, IntPtr.Zero);
      };
    }
    var p = new WLAN_CONNECTION_PARAMETERS { profile = profile, bssType = 1 };
    uint c = WlanConnect(handle, ref iface, ref p, IntPtr.Zero);
    bool heard = c == 0 && done.WaitOne(30000);
    uint got;
    bool latest;
    lock (gate) { latest = mine == attempt; got = reason; }
    if (heard && latest && got == 0) { lock (gate) undo = null; Finish(mine, id, "connected", null); return; }
    Undo(); // leave nothing behind, and put back what was there
    if (latest) Finish(mine, id, kind == "key" && heard && BadKey(got) ? "password" : "failed", c != 0 ? "error " + c : heard ? "reason " + got.ToString("x") : "timeout");
  }

  // 48014: "key mismatch suspected". 48005: the key exchange was not answered.
  // 48012: Windows says the key has the wrong form.
  static bool BadKey(uint r) { return r == 0x48014 || r == 0x48005 || r == 0x48012; }

  static void Finish(int mine, string id, string state, string why) {
    lock (gate) { if (mine != attempt) return; joining = null; }
    Joined(id, state, why);
    Send();
  }

  static void Joined(string id, string state, string why) {
    Program.Write("{\"type\":\"wifijoin\",\"id\":" + Program.Str(id) + ",\"state\":\"" + state + "\",\"why\":" + Program.Str(why) + "}");
  }

  public static void Leave() {
    lock (gate) { attempt++; joining = null; done.Set(); }
    if (Open() && hasIface) Check(WlanDisconnect(handle, ref iface, IntPtr.Zero), "disconnect");
  }

  public static void Forget(string id) {
    bool denied;
    if (!Open()) return;
    var net = Networks(out denied).Find(delegate (Net n) { return n.id == id && n.saved; });
    if (net != null) Check(WlanDeleteProfile(handle, ref iface, net.profile, IntPtr.Zero), "forget");
    Send();
  }

  static void Check(uint r, string what) { if (r != 0) throw new InvalidOperationException("Wi-Fi " + what + " error " + r); }

  static string GetProfile(string name) {
    IntPtr xml; uint flags = 0, access;
    if (WlanGetProfile(handle, ref iface, name, IntPtr.Zero, out xml, ref flags, out access) != 0) return null;
    try { return Marshal.PtrToStringUni(xml); } finally { WlanFreeMemory(xml); }
  }

  static string Xml(Net n, string name, string key) {
    string auth, enc;
    bool wep = n.auth == 2 || (n.auth == 1 && n.secure);
    switch (n.auth) {
      case 2: auth = "shared"; break;
      case 4: auth = "WPAPSK"; break;
      case 7: auth = "WPA2PSK"; break;
      case 9: auth = "WPA3SAE"; break;
      case 10: auth = "OWE"; break;
      default: auth = "open"; break;
    }
    enc = wep ? "WEP" : auth == "open" ? "none" : n.cipher == 2 ? "TKIP" : "AES";
    string shared = "";
    if (key != null && enc != "none" && auth != "OWE")
      shared = "<sharedKey><keyType>" + (wep || (key.Length == 64 && auth != "WPA3SAE") ? "networkKey" : "passPhrase") +
        "</keyType><protected>false</protected><keyMaterial>" + Esc(key) + "</keyMaterial></sharedKey>";
    // Routers that offer WPA2 and WPA3 together report WPA3.
    string mixed = n.auth == 9 ? "<transitionMode xmlns=\"http://www.microsoft.com/networking/WLAN/profile/v4\">true</transitionMode>" : "";
    return "<?xml version=\"1.0\"?><WLANProfile xmlns=\"http://www.microsoft.com/networking/WLAN/profile/v1\"><name>" + Esc(name) + "</name>" +
      "<SSIDConfig><SSID><hex>" + n.id + "</hex></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>auto</connectionMode>" +
      "<MSM><security><authEncryption><authentication>" + auth + "</authentication><encryption>" + enc + "</encryption><useOneX>false</useOneX>" + mixed + "</authEncryption>" +
      shared + "</security></MSM></WLANProfile>";
  }

  // XML text; characters XML cannot hold at all become "?".
  public static string Esc(string s) {
    var sb = new StringBuilder();
    for (int i = 0; i < s.Length; i++) {
      char ch = s[i];
      if (ch == '&') sb.Append("&amp;");
      else if (ch == '<') sb.Append("&lt;");
      else if (ch == '>') sb.Append("&gt;");
      else if (ch == '"') sb.Append("&quot;");
      else if (ch == '\'') sb.Append("&apos;");
      else if (char.IsHighSurrogate(ch) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1])) { sb.Append(ch).Append(s[++i]); }
      else if (ch < 0x20 || ch > 0xFFFD || char.IsSurrogate(ch)) sb.Append('?');
      else sb.Append(ch);
    }
    return sb.ToString();
  }

  static IntPtr At(IntPtr p, long offset) { return new IntPtr(p.ToInt64() + offset); }

  // DOT11_SSID (length, 32 bytes) as hex.
  static string Ssid(IntPtr p) {
    int n = Math.Max(0, Math.Min(32, Marshal.ReadInt32(p)));
    var b = new byte[n];
    Marshal.Copy(At(p, 4), b, 0, n);
    return BitConverter.ToString(b).Replace("-", "");
  }

  static string Name(string hex) {
    var b = new byte[hex.Length / 2];
    for (int i = 0; i < b.Length; i++) b[i] = Convert.ToByte(hex.Substring(i * 2, 2), 16);
    return Encoding.UTF8.GetString(b);
  }

  delegate void WLAN_NOTIFICATION_CALLBACK(IntPtr data, IntPtr ctx);

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct WLAN_CONNECTION_PARAMETERS { public int mode; [MarshalAs(UnmanagedType.LPWStr)] public string profile; public IntPtr ssid, bssids; public int bssType; public uint flags; }

  [DllImport("wlanapi.dll")] static extern uint WlanOpenHandle(uint version, IntPtr reserved, out uint negotiated, out IntPtr handle);
  [DllImport("wlanapi.dll")] static extern uint WlanRegisterNotification(IntPtr handle, uint source, bool ignoreDuplicates, WLAN_NOTIFICATION_CALLBACK cb, IntPtr ctx, IntPtr reserved, out uint previous);
  [DllImport("wlanapi.dll")] static extern uint WlanEnumInterfaces(IntPtr handle, IntPtr reserved, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern uint WlanScan(IntPtr handle, ref Guid iface, IntPtr ssid, IntPtr ie, IntPtr reserved);
  [DllImport("wlanapi.dll")] static extern uint WlanGetAvailableNetworkList(IntPtr handle, ref Guid iface, uint flags, IntPtr reserved, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern uint WlanQueryInterface(IntPtr handle, ref Guid iface, int op, IntPtr reserved, out int size, out IntPtr data, IntPtr type);
  [DllImport("wlanapi.dll")] static extern uint WlanConnect(IntPtr handle, ref Guid iface, ref WLAN_CONNECTION_PARAMETERS p, IntPtr reserved);
  [DllImport("wlanapi.dll")] static extern uint WlanDisconnect(IntPtr handle, ref Guid iface, IntPtr reserved);
  [DllImport("wlanapi.dll", CharSet = CharSet.Unicode)] static extern uint WlanSetProfile(IntPtr handle, ref Guid iface, uint flags, string xml, string security, bool overwrite, IntPtr reserved, out uint reason);
  [DllImport("wlanapi.dll", CharSet = CharSet.Unicode)] static extern uint WlanGetProfile(IntPtr handle, ref Guid iface, string name, IntPtr reserved, out IntPtr xml, ref uint flags, out uint access);
  [DllImport("wlanapi.dll", CharSet = CharSet.Unicode)] static extern uint WlanDeleteProfile(IntPtr handle, ref Guid iface, string name, IntPtr reserved);
  [DllImport("wlanapi.dll")] static extern void WlanFreeMemory(IntPtr p);
}

// Tells when Wi-Fi or a Bluetooth device connects or disconnects, for island's
// peeks. Whatever is there at the start is not news. Called straight from
// Windows' notifications, so nothing here may block.
//
// A disconnect somebody asked for is told at once. A link that just went away
// may be back in a moment: it gets DROP_MS, and CONNECT_MS weeds out links that
// do not hold. A connection is told once, until its end has been told.
static class Events {
  const int DROP_MS = 500, CONNECT_MS = 200;
  class Link { public string kind, told, now, name; public int turn; public Timer timer; } // timer: kept, or the GC could stop it
  static readonly Dictionary<string, Link> links = new Dictionary<string, Link>();

  public static void Wifi(string ssid, bool asked = false) { Set("wifi", "wifi", ssid, ssid, asked, false); }
  // `late`: seen for the first time after the start, so being connected is news.
  public static void Bt(string id, string name, bool connected, bool asked = false, bool late = false) { Set("bt", "bt" + id, name, connected ? name : null, asked, late); }

  // The radio is off: so are all its links.
  public static void RadioOff(string kind) {
    var keys = new List<string>();
    lock (links) foreach (var l in links) if (l.Value.kind == kind) keys.Add(l.Key);
    foreach (var key in keys) Set(kind, key, null, null, true, false);
  }

  // `now` is what the link is connected to, null for nothing.
  static void Set(string kind, string key, string name, string now, bool asked, bool late) {
    lock (links) {
      Link l;
      string id = key.Substring(kind.Length);
      if (!links.TryGetValue(key, out l)) {
        links[key] = l = new Link { kind = kind, told = late ? null : now, now = late ? null : now, name = name };
        if (!late) return;
      }
      if (name != null) l.name = name;
      // Asked for, and still being held back: now it can go.
      if (l.now == now && !(asked && now == null && l.told != null)) return;
      l.now = now;
      int turn = ++l.turn;
      if (l.timer != null) l.timer.Dispose();
      l.timer = new Timer(delegate { Tell(l, id, turn, 0); }, null, now != null ? CONNECT_MS : asked ? 0 : DROP_MS, Timeout.Infinite);
    }
  }

  static void Tell(Link l, string id, int turn, int tries) {
    string was, now;
    // While the Bluetooth radio goes off, Windows first calls its devices
    // connected once more. The device itself knows better: ask it, for up to 1 s.
    bool bt;
    lock (links) { if (l.turn != turn || l.told == l.now) return; bt = l.kind == "bt" && l.now != null; }
    if (bt && tries < 5 && !global::Bt.Agrees(id)) {
      lock (links) if (l.turn == turn) l.timer = new Timer(delegate { Tell(l, id, turn, tries + 1); }, null, CONNECT_MS, Timeout.Infinite);
      return;
    }
    lock (links) {
      if (l.turn != turn || l.told == l.now) return;
      was = l.told; now = l.now; l.told = l.now;
    }
    Program.Write("{\"type\":\"event\",\"kind\":\"" + l.kind + "\",\"name\":" + Program.Str(now ?? was) + ",\"connected\":" + (now != null ? "true" : "false") + "}");
    Program.SafeRun(delegate () { Island.Send(l.kind, now ?? was, now != null); });
  }
}

// Tells island (github.com/yatinannam/island) about them, on the pipe it
// listens on. The same checks as its own islandctl.cs (MIT): the server has to
// run as this Windows user, and learns who we are but cannot act as us. No
// island, no message. docs/ISLAND-LINK.md has the format.
static class Island {
  const uint GENERIC_WRITE = 0x40000000, OPEN_EXISTING = 3, SECURITY_SQOS_PRESENT = 0x00100000, SECURITY_IDENTIFICATION = 0x00010000;
  const uint QUERY_LIMITED = 0x1000, TOKEN_QUERY = 0x0008;
  const int ERROR_PIPE_BUSY = 231, TIMEOUT_MS = 500;
  static readonly IntPtr Invalid = new IntPtr(-1);
  static readonly object gate = new object();

  static string PipeName() {
    string test = Environment.GetEnvironmentVariable("ISLAND_PIPE"); // as islandctl, for tests
    if (!string.IsNullOrEmpty(test) && test.StartsWith(@"\\.\pipe\", StringComparison.OrdinalIgnoreCase)) return test;
    var sb = new StringBuilder();
    foreach (char c in Environment.UserName.ToLowerInvariant()) sb.Append(char.IsLetterOrDigit(c) && c < 128 ? c : '_');
    return @"\\.\pipe\island-" + sb.ToString();
  }

  public static string Send(string kind, string name, bool connected) {
    long t = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
    string json = "{\"v\":1,\"src\":\"droplet\",\"event\":\"Connection\",\"kind\":\"" + kind + "\",\"name\":" + Program.Str(name)
      + ",\"connected\":" + (connected ? "true" : "false") + ",\"t\":" + t.ToString(CultureInfo.InvariantCulture) + "}\n";
    // One at a time; if a server ever stops reading, the next ones give up.
    if (!Monitor.TryEnter(gate, 2000)) return "busy";
    try {
      IntPtr pipe = Open(PipeName());
      if (pipe == Invalid) return "island is not running";
      try {
        if (!SameUser(pipe)) return "refused: the pipe is not this user's";
        var bytes = Encoding.UTF8.GetBytes(json);
        uint n;
        return WriteFile(pipe, bytes, (uint)bytes.Length, out n, IntPtr.Zero) && n == bytes.Length ? "sent" : "not sent";
      } finally { CloseHandle(pipe); }
    } finally { Monitor.Exit(gate); }
  }

  static IntPtr Open(string name) {
    int end = Environment.TickCount + TIMEOUT_MS;
    while (true) {
      IntPtr h = CreateFileW(name, GENERIC_WRITE, 0, IntPtr.Zero, OPEN_EXISTING, SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, IntPtr.Zero);
      if (h != Invalid) return h;
      if (Marshal.GetLastWin32Error() != ERROR_PIPE_BUSY) return Invalid;
      int left = end - Environment.TickCount;
      if (left <= 0 || !WaitNamedPipeW(name, (uint)left)) return Invalid;
    }
  }

  static bool SameUser(IntPtr pipe) {
    uint pid;
    if (!GetNamedPipeServerProcessId(pipe, out pid)) return false;
    IntPtr process = OpenProcess(QUERY_LIMITED, false, pid);
    if (process == IntPtr.Zero) return false;
    IntPtr token = IntPtr.Zero;
    try {
      if (!OpenProcessToken(process, TOKEN_QUERY, out token)) return false;
      using (var theirs = new System.Security.Principal.WindowsIdentity(token))
      using (var mine = System.Security.Principal.WindowsIdentity.GetCurrent())
        return theirs.User != null && theirs.User.Equals(mine.User);
    } finally {
      if (token != IntPtr.Zero) CloseHandle(token);
      CloseHandle(process);
    }
  }

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sa, uint disposition, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool WaitNamedPipeW(string name, uint timeout);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool WriteFile(IntPtr h, byte[] buffer, uint count, out uint written, IntPtr overlapped);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool GetNamedPipeServerProcessId(IntPtr pipe, out uint pid);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("kernel32.dll")]
  static extern bool CloseHandle(IntPtr h);
}

static class Bt {
  class Dev { public string id, name; public bool connected; public Guid container; public List<string> aeps = new List<string>(); }

  const string Container = "System.Devices.Aep.ContainerId", Address = "System.Devices.Aep.DeviceAddress", Linked = "System.Devices.Aep.IsConnected";
  static readonly string[] Props = { Container, Address, Linked };
  static readonly AutoResetEvent changed = new AutoResetEvent(false);
  static readonly List<DeviceWatcher> paired = new List<DeviceWatcher>(); // kept alive
  static readonly object gate = new object();

  // The paired devices as the watchers tell them, one entry per address and kind.
  class Aep { public string aep, id, name; public bool connected; }
  static readonly List<Aep> known = new List<Aep>();
  static readonly Dictionary<string, int> leaving = new Dictionary<string, int>(); // disconnected from here: id, when
  static List<string> told = new List<string>();
  static int starting = 2; // watchers still listing what was there before
  static bool ready;

  // Follows the paired devices: added, removed, connected, disconnected.
  public static void Start() {
    foreach (var sel in Selectors(true)) {
      var w = DeviceInformation.CreateWatcher(sel, Props, DeviceInformationKind.AssociationEndpoint);
      w.Added += delegate (DeviceWatcher s, DeviceInformation d) {
        string id = AddressOf(d);
        if (id != null && !string.IsNullOrEmpty(d.Name))
          Change(delegate () { known.RemoveAll(delegate (Aep a) { return a.aep == d.Id; }); known.Add(new Aep { aep = d.Id, id = id, name = d.Name, connected = On(d.Properties) == true }); });
        changed.Set();
      };
      w.Updated += delegate (DeviceWatcher s, DeviceInformationUpdate d) {
        bool? on = On(d.Properties);
        if (on.HasValue) Change(delegate () { foreach (var a in known) if (a.aep == d.Id) a.connected = on.Value; });
        changed.Set();
      };
      w.Removed += delegate (DeviceWatcher s, DeviceInformationUpdate d) {
        Change(delegate () { known.RemoveAll(delegate (Aep a) { return a.aep == d.Id; }); });
        changed.Set();
      };
      w.EnumerationCompleted += delegate { Change(delegate () { if (--starting == 0) ready = true; }); };
      paired.Add(w);
      w.Start();
    }
    // For the panel's list.
    while (true) {
      changed.WaitOne();
      Thread.Sleep(150);
      changed.Reset();
      if (Program.Watching) Program.SafeRun(Send);
    }
  }

  static bool? On(IReadOnlyDictionary<string, object> props) {
    object v;
    return props.TryGetValue(Linked, out v) && v is bool ? (bool?)(bool)v : null;
  }

  // Takes a change over and tells Events right away. The first time is the list
  // of what is there, which is not news.
  static void Change(Action a) {
    lock (known) {
      bool late = ready;
      a();
      if (!ready) return;
      var ids = new List<string>();
      foreach (var d in Merge(known)) {
        ids.Add(d.id);
        Events.Bt(d.id, d.name, d.connected, !d.connected && Left(d.id), late);
      }
      foreach (var id in told) if (!ids.Contains(id)) Events.Bt(id, null, false, true); // removed
      told = ids;
    }
  }

  public static void RadioOff() {
    lock (known) foreach (var a in known) a.connected = false;
    Events.RadioOff("bt");
  }

  // Whether the device itself says it is connected, not only the list. True when
  // it can't be asked: then the list has the last word.
  public static bool Agrees(string id) {
    var all = new List<string>();
    lock (known) foreach (var d in Merge(known)) if (d.id == id) foreach (var a in known) if (a.connected && (a.id == id || a.name == d.name)) all.Add(a.aep);
    if (all.Count == 0) return true;
    foreach (var aep in all)
      try {
        if (aep.StartsWith("BluetoothLE")) { using (var d = Program.Await(BluetoothLEDevice.FromIdAsync(aep), 1000)) if (d == null || d.ConnectionStatus == BluetoothConnectionStatus.Connected) return true; }
        else using (var d = Program.Await(BluetoothDevice.FromIdAsync(aep), 1000)) if (d == null || d.ConnectionStatus == BluetoothConnectionStatus.Connected) return true;
      } catch (Exception) { return true; }
    return false;
  }

  static void Leaving(string id) { lock (leaving) leaving[id] = Environment.TickCount; }
  static bool Left(string id) { int at; lock (leaving) return leaving.TryGetValue(id, out at) && Environment.TickCount - at < 15000; }

  static string[] Selectors(bool isPaired) {
    return new[] { BluetoothDevice.GetDeviceSelectorFromPairingState(isPaired), BluetoothLEDevice.GetDeviceSelectorFromPairingState(isPaired) };
  }

  // One per device: dual-mode ones are listed twice, by address or by name.
  static List<Dev> Merge(List<Aep> all) {
    var list = new List<Dev>();
    foreach (var a in all) {
      var dev = list.Find(delegate (Dev x) { return x.id == a.id || x.name == a.name; });
      if (dev == null) { dev = new Dev { id = a.id, name = a.name }; list.Add(dev); }
      if (a.connected) dev.connected = true;
    }
    return list;
  }

  // The same, asked from Windows now, with what the panel needs.
  static List<Dev> Paired() {
    var list = new List<Dev>();
    foreach (var sel in Selectors(true))
      foreach (var d in Program.Await(DeviceInformation.FindAllAsync(sel, Props, DeviceInformationKind.AssociationEndpoint))) {
        string id = AddressOf(d);
        if (id == null || string.IsNullOrEmpty(d.Name)) continue;
        var dev = list.Find(delegate (Dev x) { return x.id == id || x.name == d.Name; });
        if (dev == null) { dev = new Dev { id = id, name = d.Name }; list.Add(dev); }
        dev.aeps.Add(d.Id);
        object v;
        if (d.Properties.TryGetValue(Linked, out v) && v is bool && (bool)v) dev.connected = true;
        if (d.Properties.TryGetValue(Container, out v) && v is Guid) dev.container = (Guid)v;
      }
    return list;
  }

  static string AddressOf(DeviceInformation d) {
    object v;
    string s = d.Properties.TryGetValue(Address, out v) ? v as string : null;
    return s == null ? null : s.Replace(":", "").ToUpperInvariant();
  }

  static Dev Find(string id) { return Paired().Find(delegate (Dev d) { return d.id == id; }); }

  public static void Send() { Send(Paired()); }

  // "audio": this device can be connected and disconnected from here.
  static void Send(List<Dev> list) {
    var parts = new List<string>();
    foreach (var d in list)
      parts.Add("{\"id\":" + Program.Str(d.id) + ",\"name\":" + Program.Str(d.name) + ",\"connected\":" + (d.connected ? "true" : "false") +
        ",\"audio\":" + (BtAudio.Can(d.container) ? "true" : "false") + "}");
    Program.Write("{\"type\":\"bt\",\"devices\":[" + string.Join(",", parts) + "]}");
  }

  static void Result(string op, string id, string state, string why = null) {
    Program.Write("{\"type\":\"btstep\",\"op\":\"" + op + "\",\"id\":" + Program.Str(id) + ",\"state\":\"" + state + "\",\"why\":" + Program.Str(why) + "}");
  }

  // Asks the audio driver, then waits to see whether it happened.
  public static void Link(string id, bool on) {
    string op = on ? "connect" : "disconnect";
    var d = Find(id);
    if (d == null || !BtAudio.Can(d.container)) { Result(op, id, "failed", "not possible"); return; }
    Result(op, id, "busy");
    if (on) lock (leaving) leaving.Remove(id); else Leaving(id); // before: it can be quick
    BtAudio.Send(d.container, on);
    if (!on) { Thread.Sleep(400); DropLink(id); }
    var sw = Stopwatch.StartNew();
    while (sw.ElapsedMilliseconds < 12000) {
      Thread.Sleep(300);
      d = Find(id);
      if (d != null && d.connected == on) { Result(op, id, "done"); Send(); return; }
    }
    Result(op, id, "failed", "timeout");
  }

  // The audio driver's disconnect stops the sound but can leave the link up, and
  // then Windows still counts the device as connected. This ends the link too.
  static void DropLink(string id) {
    int size = 4; // BLUETOOTH_FIND_RADIO_PARAMS: just its own size
    IntPtr radio, find = BluetoothFindFirstRadio(ref size, out radio);
    if (find == IntPtr.Zero) return;
    long address = Convert.ToInt64(id, 16);
    int got;
    DeviceIoControl(radio, 0x41000C /* IOCTL_BTH_DISCONNECT_DEVICE */, ref address, 8, IntPtr.Zero, 0, out got, IntPtr.Zero);
    CloseHandle(radio);
    BluetoothFindRadioClose(find);
  }

  [DllImport("bthprops.cpl", SetLastError = true)] static extern IntPtr BluetoothFindFirstRadio(ref int parameters, out IntPtr radio);
  [DllImport("bthprops.cpl")] static extern bool BluetoothFindRadioClose(IntPtr find);
  [DllImport("kernel32.dll")] static extern bool DeviceIoControl(IntPtr h, uint code, ref long input, int inputSize, IntPtr output, int outputSize, out int got, IntPtr overlapped);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

  public static void Remove(string id) {
    var d = Find(id);
    if (d == null) return;
    Result("remove", id, "busy");
    Leaving(id);
    bool ok = true;
    foreach (var aep in d.aeps) {
      var r = Program.Await(Info(aep).Pairing.UnpairAsync(), 20000);
      if (r.Status != DeviceUnpairingResultStatus.Unpaired && r.Status != DeviceUnpairingResultStatus.AlreadyUnpaired) ok = false;
    }
    Result("remove", id, ok ? "done" : "failed");
    Send();
  }

  // The list's own objects say "not paired" even when they are; these do not.
  static DeviceInformation Info(string aep) {
    return Program.Await(DeviceInformation.CreateFromIdAsync(aep, Props, DeviceInformationKind.AssociationEndpoint), 10000);
  }

  // ---- finding and pairing

  class Found { public string id, name, aep; }
  static readonly List<DeviceWatcher> scans = new List<DeviceWatcher>();
  static readonly List<Found> found = new List<Found>();
  static int scanTurn, scansLeft;

  public static void Scan(bool on) {
    int turn;
    lock (gate) {
      turn = ++scanTurn;
      foreach (var w in scans) if (w.Status == DeviceWatcherStatus.Started || w.Status == DeviceWatcherStatus.EnumerationCompleted) w.Stop();
      scans.Clear();
      if (on) { found.Clear(); scansLeft = 2; } else scansLeft = 0;
    }
    if (on) foreach (var sel in Selectors(false)) {
      var w = DeviceInformation.CreateWatcher(sel, Props, DeviceInformationKind.AssociationEndpoint);
      w.Added += delegate (DeviceWatcher s, DeviceInformation d) { Program.SafeRun(delegate () { Add(turn, d); }); };
      w.Updated += delegate { }; // without it the watcher never completes
      w.EnumerationCompleted += delegate { lock (gate) if (turn == scanTurn) scansLeft--; SendFound(); };
      lock (gate) { if (turn != scanTurn) return; scans.Add(w); }
      w.Start();
    }
    SendFound();
  }

  static void Add(int turn, DeviceInformation d) {
    string id = AddressOf(d);
    if (id == null || string.IsNullOrEmpty(d.Name)) return; // dozens of nameless beacons
    lock (gate) {
      if (turn != scanTurn || found.Exists(delegate (Found f) { return f.id == id || f.name == d.Name; })) return;
      found.Add(new Found { id = id, name = d.Name, aep = d.Id });
    }
    SendFound();
  }

  static void SendFound() {
    var parts = new List<string>();
    bool busy;
    lock (gate) {
      busy = scansLeft > 0;
      foreach (var f in found) parts.Add("{\"id\":" + Program.Str(f.id) + ",\"name\":" + Program.Str(f.name) + "}");
    }
    Program.Write("{\"type\":\"btfound\",\"scanning\":" + (busy ? "true" : "false") + ",\"devices\":[" + string.Join(",", parts) + "]}");
  }

  static DevicePairingRequestedEventArgs asked; // waiting for the user's answer
  static Deferral deferral;

  public static void Pair(string id) {
    Found f;
    lock (gate) f = found.Find(delegate (Found x) { return x.id == id; });
    if (f == null) { Result("pair", id, "failed", "gone"); return; }
    Scan(false); // scanning and pairing at once makes both unreliable
    Result("pair", id, "busy");
    var custom = Info(f.aep).Pairing.Custom;
    TypedEventHandler<DeviceInformationCustomPairing, DevicePairingRequestedEventArgs> ask = delegate (DeviceInformationCustomPairing s, DevicePairingRequestedEventArgs e) {
      if (e.PairingKind == DevicePairingKinds.ConfirmOnly) { e.Accept(); return; } // the user has just asked for it
      string kind = e.PairingKind == DevicePairingKinds.DisplayPin ? "show" : e.PairingKind == DevicePairingKinds.ProvidePin ? "enter" : "match";
      lock (gate) { asked = e; deferral = e.GetDeferral(); }
      Program.Write("{\"type\":\"btask\",\"id\":" + Program.Str(id) + ",\"kind\":\"" + kind + "\",\"pin\":" + Program.Str(e.Pin) + "}");
      if (kind == "show") Answer(true, null); // it is typed on the device
    };
    custom.PairingRequested += ask;
    try {
      var r = Program.Await(custom.PairAsync(DevicePairingKinds.ConfirmOnly | DevicePairingKinds.DisplayPin | DevicePairingKinds.ProvidePin | DevicePairingKinds.ConfirmPinMatch), 90000);
      bool ok = r.Status == DevicePairingResultStatus.Paired || r.Status == DevicePairingResultStatus.AlreadyPaired;
      Result("pair", id, ok ? "done" : "failed", r.Status.ToString());
    } catch (Exception e) { Result("pair", id, "failed", e.GetType().Name); }
    finally { custom.PairingRequested -= ask; Answer(false, null); }
    Send();
  }

  public static void Answer(bool yes, string pin) {
    DevicePairingRequestedEventArgs a; Deferral d;
    lock (gate) { a = asked; d = deferral; asked = null; deferral = null; }
    if (a == null) return;
    try { if (yes) { if (pin != null) a.Accept(pin); else a.Accept(); } } finally { d.Complete(); }
  }
}

// Windows has no public "connect this device". For audio there is one: the
// Bluetooth audio driver takes a reconnect or disconnect request. The endpoint is
// found by the device's container ID, because with Intel's audio offload it hangs
// on Intel's driver and carries no Bluetooth address.
static class BtAudio {
  static readonly Guid Set = new Guid("7FA06C40-B8F6-4C7E-8556-E8C33A12E54D"); // KSPROPSETID_BtAudio
  const int GET = 1, SUPPORT = 0x200;

  public static bool Can(Guid container) {
    bool any = false;
    Each(container, delegate (IKsControl ks) { if (Ask(ks, 0, SUPPORT) == 0 && Ask(ks, 1, SUPPORT) == 0) any = true; });
    return any;
  }

  public static void Send(Guid container, bool connect) {
    Each(container, delegate (IKsControl ks) { Ask(ks, connect ? 0 : 1, GET); });
  }

  static int Ask(IKsControl ks, int id, int flags) {
    var p = new KSPROPERTY { set = Set, id = id, flags = flags };
    IntPtr mem = Marshal.AllocHGlobal(64);
    int got;
    try { return ks.KsProperty(ref p, Marshal.SizeOf(typeof(KSPROPERTY)), flags == GET ? IntPtr.Zero : mem, flags == GET ? 0 : 4, out got); }
    finally { Marshal.FreeHGlobal(mem); }
  }

  static void Each(Guid container, Action<IKsControl> visit) {
    if (container == Guid.Empty) return;
    var en = (IMMDeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")));
    IMMDeviceCollection all;
    en.EnumAudioEndpoints(EDataFlow.All, 1 | 4 | 8 /* active, not present, unplugged */, out all);
    int n;
    all.GetCount(out n);
    var seen = new HashSet<string>();
    for (int i = 0; i < n; i++) {
      IMMDevice d;
      all.Item(i, out d);
      if (ContainerOf(d) != container) continue;
      try {
        object o;
        Guid topo = typeof(IDeviceTopology).GUID, ctl = typeof(IKsControl).GUID;
        d.Activate(ref topo, 23, IntPtr.Zero, out o);
        IConnector con;
        ((IDeviceTopology)o).GetConnector(0, out con);
        string to;
        if (con.GetDeviceIdConnectedTo(out to) != 0 || !seen.Add(to)) continue;
        IMMDevice filter;
        en.GetDevice(to, out filter);
        filter.Activate(ref ctl, 23, IntPtr.Zero, out o);
        visit((IKsControl)o);
      } catch (Exception) { } // an endpoint left over from another driver
    }
  }

  public static Guid ContainerOf(IMMDevice d) {
    IPropertyStore store;
    d.OpenPropertyStore(0, out store);
    var key = new PROPERTYKEY { fmtid = new Guid("8c7ed206-3f8a-4827-b3ab-ae9e1faefc6c"), pid = 2 };
    PROPVARIANT pv;
    store.GetValue(ref key, out pv);
    var g = pv.vt == 72 /* VT_CLSID */ ? (Guid)Marshal.PtrToStructure(pv.p, typeof(Guid)) : Guid.Empty;
    PropVariantClear(ref pv);
    return g;
  }

  [StructLayout(LayoutKind.Sequential)] struct KSPROPERTY { public Guid set; public int id; public int flags; }

  [ComImport, Guid("28F54685-06FD-11D2-B27A-00A0C9223196"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IKsControl { [PreserveSig] int KsProperty(ref KSPROPERTY p, int size, IntPtr data, int dataSize, out int got); }

  [ComImport, Guid("2A07407E-6497-4A18-9787-32F79BD0D98F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IDeviceTopology { void GetConnectorCount(out int count); void GetConnector(int index, out IConnector c); }

  [ComImport, Guid("9C2C4058-23F5-41DE-877A-DF3AF236A09E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IConnector {
    void GetConnectorType(out int type);
    void GetDataFlow(out int flow);
    void ConnectTo(IntPtr other);
    void Disconnect();
    void IsConnected([MarshalAs(UnmanagedType.Bool)] out bool on);
    void GetConnectedTo(out IntPtr other);
    void GetConnectorIdConnectedTo([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetDeviceIdConnectedTo([MarshalAs(UnmanagedType.LPWStr)] out string id);
  }

  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PROPVARIANT pv);
}

// ---- taskbar ------------------------------------------------------------------

static class Taskbar {
  // Whether it hides itself, which edge it is on, and how thick it is (pixels).
  public static string Json() {
    var d = new APPBARDATA();
    d.size = Marshal.SizeOf(typeof(APPBARDATA));
    bool hides = (SHAppBarMessage(4 /* ABM_GETSTATE */, ref d).ToInt64() & 1 /* ABS_AUTOHIDE */) != 0;
    if (SHAppBarMessage(5 /* ABM_GETTASKBARPOS */, ref d) == IntPtr.Zero) return null; // Explorer is restarting
    bool flat = d.edge == 1 || d.edge == 3;
    string edge = d.edge == 0 ? "left" : d.edge == 1 ? "top" : d.edge == 2 ? "right" : "bottom";
    return "{\"type\":\"taskbar\",\"autohide\":" + (hides ? "true" : "false") + ",\"edge\":\"" + edge + "\",\"size\":" + (flat ? d.b - d.t : d.r - d.l) + "}";
  }

  [StructLayout(LayoutKind.Sequential)]
  struct APPBARDATA { public int size; public IntPtr hwnd; public uint msg; public uint edge; public int l, t, r, b; public IntPtr param; }
  [DllImport("shell32.dll")] static extern IntPtr SHAppBarMessage(uint msg, ref APPBARDATA d);
}

// The text that was copied last, for Dragnote's "Save to Rough". The clipboard stays
// locked from the first question to the last, so nothing private can come in between.
static class Clip {
  const uint TEXT = 13; // CF_UNICODETEXT
  const int LONG = 200000;
  // What password managers and private browser windows put beside such a text. The
  // first two only have to be there; the others say no with a 0.
  static readonly string[] MARKS = { "ExcludeClipboardContentFromMonitorProcessing", "Clipboard Viewer Ignore" };
  static readonly string[] ALLOWS = { "CanIncludeInClipboardHistory", "CanUploadToCloudClipboard" };

  public static string Json(string id) {
    string text = null, state = "busy";
    uint seq = 0;
    for (int i = 0; i < 15; i++) {
      if (!OpenClipboard(IntPtr.Zero)) { Thread.Sleep(20); continue; } // another app has it
      try {
        seq = GetClipboardSequenceNumber();
        state = Private() ? "private" : !IsClipboardFormatAvailable(TEXT) ? "none" : (text = Text()) == null ? "none" : text.Length > LONG ? "long" : "text";
      } finally { CloseClipboard(); }
      break;
    }
    string b64 = state == "text" ? Convert.ToBase64String(Encoding.UTF8.GetBytes(text)) : "";
    return "{\"type\":\"clip\",\"id\":\"" + id + "\",\"state\":\"" + state + "\",\"seq\":" + seq + ",\"text\":\"" + b64 + "\"}";
  }

  static bool Private() {
    foreach (string m in MARKS) if (IsClipboardFormatAvailable(RegisterClipboardFormat(m))) return true;
    foreach (string a in ALLOWS) {
      uint f = RegisterClipboardFormat(a);
      if (!IsClipboardFormatAvailable(f)) continue;
      byte[] v = Bytes(f);
      if (v == null || v.Length < 4 || BitConverter.ToInt32(v, 0) == 0) return true; // unreadable: better not
    }
    return false;
  }

  static string Text() {
    byte[] b = Bytes(TEXT);
    if (b == null) return null;
    string s = Encoding.Unicode.GetString(b, 0, b.Length & ~1);
    int end = s.IndexOf('\0');
    return end < 0 ? s : s.Substring(0, end);
  }

  static byte[] Bytes(uint format) {
    IntPtr h = GetClipboardData(format), p = h == IntPtr.Zero ? h : GlobalLock(h);
    if (p == IntPtr.Zero) return null;
    try {
      var b = new byte[(int)Math.Min((ulong)GlobalSize(h), (ulong)(LONG + 2) * 2)];
      Marshal.Copy(p, b, 0, b.Length);
      return b;
    } finally { GlobalUnlock(h); }
  }

  [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr w);
  [DllImport("user32.dll")] static extern bool CloseClipboard();
  [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
  [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h);
  [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr h);
}

// Gives the keyboard to a window of ours, and back to the one that had it.
// Windows refuses this to a program that did not get the last input, for example
// when the user is typing somewhere else, and Electron then still says "focused".
// So the answer comes from Windows: which window is really in front.
static class Front {
  static readonly object gate = new object();
  static readonly Dictionary<long, IntPtr> before = new Dictionary<long, IntPtr>(); // window -> what was in front before it
  static IntPtr now, want; // want: asked for and refused; told when the user brings it forward

  // The first call would take 80 ms longer: everything it needs is loaded now.
  public static void Warm() {
    Marshal.PrelinkAll(typeof(Front));
    foreach (var m in typeof(Front).GetMethods(System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.DeclaredOnly))
      if ((m.Attributes & System.Reflection.MethodAttributes.PinvokeImpl) == 0) System.Runtime.CompilerServices.RuntimeHelpers.PrepareMethod(m.MethodHandle);
    Look();
  }

  public static void Do(string line) {
    var p = line.Split(' ');
    long id;
    if (p.Length != 2 || !long.TryParse(p[1], out id)) return;
    IntPtr w = new IntPtr(id);
    if (p[0] == "focus") {
      Look(); // before it changes: this is where the keyboard goes back to
      bool ok = IsWindow(w) && Take(w);
      lock (gate) want = ok ? IntPtr.Zero : w;
      Look();
      Tell(w, ok);
      return;
    }
    // Closing. If the user has gone to another app already, that one keeps it.
    Look();
    IntPtr back;
    lock (gate) { want = IntPtr.Zero; if (!before.TryGetValue(id, out back)) return; }
    if (GetForegroundWindow() == w && IsWindow(back) && IsWindowVisible(back) && !IsIconic(back)) Take(back, w);
    Look();
  }

  // Something opened. What was in front since the last time is not known, so for
  // the window that is there now nothing is "before".
  public static void Start() {
    IntPtr w = GetForegroundWindow();
    lock (gate) { if (w != IntPtr.Zero && w != now) { now = w; before.Remove(w.ToInt64()); } }
  }

  // Also called by the mouse thread while something is open.
  public static void Look() {
    IntPtr w = GetForegroundWindow(), told = IntPtr.Zero;
    if (w == IntPtr.Zero) return; // changing right now
    lock (gate) {
      if (w == now) return;
      if (before.Count > 50) before.Clear();
      if (now != IntPtr.Zero) before[w.ToInt64()] = now;
      now = w;
      if (w == want) { told = w; want = IntPtr.Zero; }
    }
    if (told != IntPtr.Zero) Tell(told, true);
  }

  static void Tell(IntPtr w, bool ok) { Program.Write("{\"type\":\"focus\",\"window\":\"" + w.ToInt64() + "\",\"ok\":" + (ok ? "true" : "false") + "}"); }

  // `only`: stop as soon as anything but this window is in front.
  static bool Take(IntPtr w, IntPtr only = default(IntPtr)) {
    for (int i = 0; i < 4; i++) {
      IntPtr f = GetForegroundWindow();
      if (f == w) return true;
      if (only != IntPtr.Zero && f != only && f != IntPtr.Zero) return false;
      SetForegroundWindow(w);
      if (GetForegroundWindow() == w) return true;
      // As part of the input of the app in front it is allowed. Not with an app
      // that hangs: we would wait for it.
      uint pid, other = f == IntPtr.Zero ? 0 : GetWindowThreadProcessId(f, out pid), me = GetCurrentThreadId();
      if (other != 0 && other != me && !IsHungAppWindow(f) && AttachThreadInput(me, other, true)) {
        try { SetForegroundWindow(w); } finally { AttachThreadInput(me, other, false); }
        if (GetForegroundWindow() == w) return true;
      }
      // Or as the program with the last input: a key that does not exist, as in WinA.
      if (i > 0) {
        keybd_event(0xE8, 0, 0, UIntPtr.Zero);
        keybd_event(0xE8, 0, 2, UIntPtr.Zero);
        SetForegroundWindow(w);
      }
      Thread.Sleep(15);
    }
    return GetForegroundWindow() == w;
  }

  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr w);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
}

// Whether the window at a point fills its whole screen: a game, a video, a
// presentation. Asked by Dragnote twice a second. Windows
// that let the mouse through (droplet's own, overlays) are not seen by it.
static class Full {
  public static void Answer(string line) {
    var p = line.Split(' ');
    int x, y;
    if (p.Length != 3 || !int.TryParse(p[1], out x) || !int.TryParse(p[2], out y)) return;
    IntPtr old = IntPtr.Zero;
    try { old = SetThreadDpiAwarenessContext((IntPtr)(-4)); } catch (EntryPointNotFoundException) { }
    bool on;
    try { on = At(x, y); }
    finally { if (old != IntPtr.Zero) SetThreadDpiAwarenessContext(old); }
    Program.Write("{\"type\":\"full\",\"x\":" + x + ",\"y\":" + y + ",\"on\":" + (on ? "true" : "false") + "}");
  }

  static bool At(int x, int y) {
    int state;
    // An exclusive Direct3D app or a presentation, whatever its window says.
    if (SHQueryUserNotificationState(out state) == 0 && (state == 3 || state == 4)) return true;
    IntPtr w = GetAncestor(WindowFromPoint(new POINT { x = x, y = y }), 2 /* GA_ROOT */);
    if (w == IntPtr.Zero || w == GetShellWindow()) return false;
    var name = new StringBuilder(64);
    GetClassName(w, name, name.Capacity);
    if (name.ToString() == "WorkerW" || name.ToString() == "Progman") return false; // the desktop
    // Maximised with a hidden taskbar also covers everything, but it still has
    // its frame. Fullscreen apps take theirs off.
    if (IsZoomed(w) && (GetWindowLong(w, -16) & 0x00C40000 /* caption, sizing border */) != 0) return false;
    RECT r;
    var m = new MONITORINFO { size = 40 };
    if (!GetWindowRect(w, out r) || !GetMonitorInfo(MonitorFromPoint(new POINT { x = x, y = y }, 2), ref m)) return false;
    return r.l <= m.all.l && r.t <= m.all.t && r.r >= m.all.r && r.b >= m.all.b;
  }

  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int size; public RECT all, work; public uint flags; }
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr w, uint what);
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int max);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr w);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr w, int index);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint how);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
}

// Win+A opens the panel instead of Quick Settings, only while the setting is on.
// Windows gives no other way: RegisterHotKey refuses Win+A.
static class WinA {
  static Thread thread;
  static uint threadId;
  static HookProc proc;
  static bool eaten;

  public static void Watch(bool on) {
    if (on && thread == null) {
      thread = new Thread(Loop);
      thread.IsBackground = true;
      thread.Priority = ThreadPriority.Highest; // every key on the machine passes here
      thread.Start();
    } else if (!on && thread != null) {
      PostThreadMessage(threadId, 0x12 /* WM_QUIT */, IntPtr.Zero, IntPtr.Zero);
      thread = null;
    }
  }

  static void Loop() {
    MSG m;
    PeekMessage(out m, IntPtr.Zero, 0, 0, 0); // gives the thread a queue
    threadId = GetCurrentThreadId();
    proc = Hook;
    IntPtr h = SetWindowsHookEx(13 /* WH_KEYBOARD_LL */, proc, GetModuleHandle(null), 0);
    while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
    UnhookWindowsHookEx(h);
  }

  static bool Held(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }

  static IntPtr Hook(int code, IntPtr msg, IntPtr data) {
    if (code == 0 && Marshal.ReadInt32(data) == 0x41 /* A */) {
      int m = msg.ToInt32();
      bool down = m == 0x100 || m == 0x104;
      if (down && (Held(0x5B) || Held(0x5C)) && !Held(0x10) && !Held(0x11) && !Held(0x12)) {
        if (!eaten) {
          eaten = true;
          // Another key between Win down and up, or Windows opens Start.
          keybd_event(0xE8, 0, 0, UIntPtr.Zero);
          keybd_event(0xE8, 0, 2, UIntPtr.Zero);
          ThreadPool.QueueUserWorkItem(delegate { Program.Write("{\"type\":\"wina\"}"); });
        }
        return (IntPtr)1;
      }
      if (!down && eaten) { eaten = false; return (IntPtr)1; }
    }
    return CallNextHookEx(IntPtr.Zero, code, msg, data);
  }

  delegate IntPtr HookProc(int code, IntPtr msg, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint msg; public IntPtr w, l; public uint time; public int x, y; }
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr mod, uint thread);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr msg, IntPtr data);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr hwnd, uint min, uint max);
  [DllImport("user32.dll")] static extern bool PeekMessage(out MSG m, IntPtr hwnd, uint min, uint max, uint remove);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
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

#if STORE

// ---- start with Windows, in the Store package ---------------------------------

// The task in the package's manifest (store/extensions.xml). When the user has
// switched it off in Windows, only they can switch it on again.
static class Startup {
  const string Id = "droplet";
  static Windows.ApplicationModel.StartupTask Get() { return Program.Await(Windows.ApplicationModel.StartupTask.GetAsync(Id)); }

  public static void Set(bool on) {
    var t = Get();
    if (on) Program.Await(t.RequestEnableAsync());
    else t.Disable();
  }

  public static void Send() {
    string state = "unavailable"; // not running from the package
    try { state = Get().State.ToString(); } catch (Exception) { }
    Program.Write("{\"type\":\"startup\",\"state\":" + Program.Str(state) + "}");
  }
}

#else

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

  static readonly object gate = new object();
  static readonly AutoResetEvent wake = new AutoResetEvent(false);
  static bool? want; // asked for and not written yet

  public static bool? Get() {
    lock (gate) if (want.HasValue) return want;
    var d = Read();
    if (!Known(d)) return null;
    return d[18] == 0x15;
  }

  public static void Set(bool on) {
    lock (gate) want = on;
    wake.Set();
  }

  // Windows' clock for this is whole seconds, and it ignores a record that is not
  // newer than the last one. So: at most one write a second, always the last state
  // asked for. The first click acts at once, only quick ones after it wait.
  public static void Start() {
    var t = new Thread(delegate () {
      while (true) {
        wake.WaitOne();
        bool busy = true;
        while (busy) {
          Program.SafeRun(Write);
          Thread.Sleep(1050);
          lock (gate) busy = want.HasValue;
        }
      }
    });
    t.IsBackground = true;
    t.Start();
    var w = new Thread(Watch);
    w.IsBackground = true;
    w.Start();
  }

  // Tells the page whenever the record changes: Settings, Quick Settings, a schedule.
  static void Watch() {
    IntPtr key;
    if (RegOpenKeyEx((UIntPtr)0x80000001u, KeyPath, 0, 0x20019 /* KEY_READ */, out key) != 0) return;
    while (RegNotifyChangeKeyValue(key, false, 4 /* a value changed */, IntPtr.Zero, false) == 0) Program.SendToggles();
  }

  static void Write() {
    bool on;
    lock (gate) { if (!want.HasValue) return; on = want.Value; want = null; }
    var d = Read();
    if (!Known(d) || (d[18] == 0x15) == on) return;
    var b = new List<byte>(d);
    if (on) b.InsertRange(23, new byte[] { 0x10, 0 });
    else b.RemoveRange(23, 2);
    b[18] = (byte)(on ? 0x15 : 0x13);
    // Bytes 10-14: when it changed, Unix seconds, 7 bits per byte.
    long t = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds, last = 0;
    for (int i = 14; i >= 10; i--) last = (last << 7) | (long)(d[i] & 0x7f);
    t = Math.Max(t, last + 1);
    for (int i = 10; i < 15; i++) { b[i] = (byte)((t & 0x7f) | (i < 14 ? 0x80L : 0L)); t >>= 7; }
    using (var k = Registry.CurrentUser.OpenSubKey(KeyPath, true)) k.SetValue("Data", b.ToArray(), RegistryValueKind.Binary);
  }

  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegOpenKeyEx(UIntPtr root, string path, int options, int access, out IntPtr key);
  [DllImport("advapi32.dll")] static extern int RegNotifyChangeKeyValue(IntPtr key, bool subtree, int filter, IntPtr ev, bool async);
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

#endif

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
    Front.Start();
    Down(); // forget clicks from before
    bool was = true;
    while (on) {
      bool now = Down();
      Front.Look();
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
