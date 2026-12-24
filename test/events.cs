// Plays connections to the helper's Events class, in real time (events.test.js).
using System;
using System.Text;
using System.Threading;

static class EventsTest {
  static void Main() {
    Console.OutputEncoding = new UTF8Encoding(false);
    Events.Wifi("Home_5G"); // connected at the start: never reported
    foreach (var n in new[] { "Headphones", "Blip", "Speaker" }) Events.Bt(n, n, true);
    Thread.Sleep(100);
    Events.Wifi(null);
    foreach (var n in new[] { "Headphones", "Blip", "Speaker" }) Events.Bt(n, n, false);
    Thread.Sleep(800);
    Events.Bt("Blip", "Blip", true);
    Thread.Sleep(1400); // 2.2 s after the drop
    Events.Wifi("Home_5G");
    Events.Bt("Headphones", "Headphones", true);
    Thread.Sleep(1200);
    Events.Wifi(null); // to another network
    Thread.Sleep(400);
    Events.Wifi("Library_WiFi");
    Thread.Sleep(1800);
  }
}
