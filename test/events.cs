// Plays connections to the helper in real time, without touching a radio, and
// prints what it reports as "<ms since the cause> <event>" (events.test.js).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class EventsTest {
  static readonly Stopwatch clock = Stopwatch.StartNew();
  static readonly Dictionary<string, long> causes = new Dictionary<string, long>();
  static readonly Guid Iface = new Guid("11111111-2222-3333-4444-555555555555");
  static TextWriter real;

  class Timed : StringWriter {
    public override void WriteLine(string s) {
      long now = clock.ElapsedMilliseconds;
      string name = s.Contains("\"kind\":\"wifi\"") ? "wifi" : s.Substring(s.IndexOf("\"name\":\"") + 8).Split('"')[0];
      lock (causes) real.WriteLine((now - causes[name]) + " " + s);
      real.Flush();
    }
    public override void Write(string s) { WriteLine(s.TrimEnd('\n', '\r')); }
  }

  static void At(string name) { lock (causes) causes[name] = clock.ElapsedMilliseconds; }

  // What Windows sends: WLAN_NOTIFICATION_DATA with WLAN_CONNECTION_NOTIFICATION_DATA.
  static void Windows(int code, string ssid, int reason, Guid? iface = null) {
    IntPtr data = Marshal.AllocHGlobal(40), p = Marshal.AllocHGlobal(1024);
    for (int i = 0; i < 1024; i += 4) Marshal.WriteInt32(p, i, 0);
    var b = Encoding.UTF8.GetBytes(ssid);
    Marshal.WriteInt32(p, 516, b.Length);
    for (int i = 0; i < b.Length; i++) Marshal.WriteByte(p, 520 + i, b[i]);
    Marshal.WriteInt32(p, 560, reason);
    Marshal.WriteInt32(data, 0, 8);
    Marshal.WriteInt32(data, 4, code);
    Marshal.StructureToPtr(iface ?? Iface, new IntPtr(data.ToInt64() + 8), false);
    Marshal.WriteInt32(data, 24, 1024);
    Marshal.WriteIntPtr(data, 32, p);
    At("wifi");
    typeof(Wlan).GetMethod("Notified", BindingFlags.NonPublic | BindingFlags.Static).Invoke(null, new object[] { data, IntPtr.Zero });
    Marshal.FreeHGlobal(p); Marshal.FreeHGlobal(data);
  }

  static void Bt(string name, bool on, bool asked = false, bool late = false) { At(name); Events.Bt(name, name, on, asked, late); }

  static void Main() {
    Console.OutputEncoding = new UTF8Encoding(false);
    real = Console.Out;
    Console.SetOut(new Timed());
    typeof(Wlan).GetField("iface", BindingFlags.NonPublic | BindingFlags.Static).SetValue(null, Iface);
    typeof(Wlan).GetField("hasIface", BindingFlags.NonPublic | BindingFlags.Static).SetValue(null, true);
    Events.Wifi("Home_5G"); // connected at the start: never reported
    foreach (var n in new[] { "Asked", "Drop", "Blip", "Flap", "Held", "Radio1", "Radio2" }) Bt(n, true);
    Bt("New", true, false, true);          // paired and connected after the start
    Thread.Sleep(50);

    var wifi = new Thread(delegate () {
      for (int i = 0; i < 2; i++) { // Windows ends it: "disconnecting", and half a second later "disconnected"
        Windows(20, "Home_5G", 0); Thread.Sleep(550); Windows(20, "Home_5G", 0); Windows(21, "Home_5G", 0); Thread.Sleep(600);
        Windows(10, "Home_5G", 0); Windows(10, "Home_5G", 0); Thread.Sleep(400); // told twice by Windows, once by us
      }
      Windows(21, "Home_5G", 0); Thread.Sleep(700); // lost
      Windows(10, "Home_5G", 0); Thread.Sleep(400);
      Windows(21, "Home_5G", 0); Thread.Sleep(300); // lost, and back in time
      Windows(10, "Home_5G", 0); Thread.Sleep(400);
      var joining = typeof(Wlan).GetField("joining", BindingFlags.NonPublic | BindingFlags.Static);
      joining.SetValue(null, "4C"); // droplet joins another network
      Windows(20, "Home_5G", 0); Thread.Sleep(530); Windows(21, "Home_5G", 0); Thread.Sleep(300);
      Windows(10, "Library_WiFi", 0); joining.SetValue(null, null); Thread.Sleep(400);
      Windows(10, "Bad", 0x28002); Windows(20, "x", 0, Guid.NewGuid()); Thread.Sleep(600); // failed; another adapter
    });
    wifi.Start();

    Bt("Asked", false, true); Bt("Drop", false); Bt("Blip", false); Bt("Held", false);
    Thread.Sleep(100);
    Bt("Held", false, true);               // the reason came later: no more waiting
    Thread.Sleep(200);
    Bt("Blip", true);
    for (int i = 0; i < 6; i++) { Bt("Flap", i % 2 == 1); Thread.Sleep(60); }
    At("Radio1"); At("Radio2");
    Events.RadioOff("bt");                 // Blip and Flap end here too
    At("Blip"); At("Flap"); At("New");
    Thread.Sleep(700);
    Bt("Drop", true);
    wifi.Join();
    Environment.Exit(0);
  }
}
