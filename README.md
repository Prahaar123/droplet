# droplet

A macOS-style Control Center for Windows. It falls from the top of the screen as a water drop, splashes, and spreads into the panel. On close it pulls back into a drop and rises into the screen edge.

Built for a future pull request to [island](https://github.com/yatinannam/island) (same stack: Electron, plus a C# helper compiled with the `csc.exe` that ships with Windows).

## What's in the panel

| Part | How it works | Status |
|---|---|---|
| Wi-Fi on/off, networks in range, join, leave, forget | WinRT `Radio` + Native Wifi API | Works for saved networks; joining a new one not yet tried with a right password |
| Bluetooth on/off, connect and disconnect audio devices | WinRT `Radio`, audio driver properties | Works on Windows 11 |
| Bluetooth: find, pair, remove | WinRT `DeviceInformation` | Finding works; pairing and removing not yet tried |
| Opening from the taskbar, the top edge, a hotkey or Win+A | `SHAppBarMessage`, keyboard hook | Works; taskbars that stay visible only simulated |
| Dark mode | Theme registry values + `WM_SETTINGCHANGE` | Works on Windows 11 |
| Power mode (efficiency / balanced / performance) | `PowerSetActiveOverlayScheme` | Reads correctly; setting only tried with unchanged values |
| Built-in screen brightness | WMI `WmiMonitorBrightnessMethods` | Works on Windows 11 |
| External monitor brightness | DDC/CI (`dxva2.dll`) | Not yet tried with a monitor |
| Master volume, mute, per-app volume and mute | Core Audio COM | Reads correctly; setting only tried with unchanged values |
| Switch output device | `IPolicyConfig` (what EarTrumpet uses) | Reads correctly; setting only tried with unchanged values |
| Night light | Windows' own registry record (no API exists) | Works on Windows 11 |
| Hotspot | `NetworkOperatorTetheringManager` | Works on Windows 11 |
| Droplet animation, panel UI | `droplet.js`, `glass.js`, `panel.*` | Works on Windows 11 |

## Run it

In PowerShell:

```powershell
cd C:\Projects\droplet
npm install
npm start
```

Then press **Ctrl+Alt+C**, click the tray icon, or rest the cursor on the top edge of the screen just left of the window buttons. Moving the cursor away, clicking anywhere else or Esc closes it. The tray menu has the settings: position, ways to open, Solid or Glass background.

On first run the helper (`helper/ccd.cs`) is compiled into `helper/bin/ccd.exe`. If compiling fails, the error appears in the terminal. Paste it to Claude.

Open `panel.html` straight in a browser to preview the animation and UI on sample data.

## Files

| File | What it does |
|---|---|
| `main.js` | Window, tray, Ctrl+Alt+C, the top-edge hot zone, closing on click-away |
| `droplet.js` | The liquid's motion, reusable: `origin: 'top'` or `'bottom'` |
| `glass.js` | Paints the liquid as blurred glass (island's pipeline) |
| `panel.html`, `panel.css`, `panel.js` | The Control Center UI, plus a mock backend for browser preview |
| `helper/ccd.cs` | Windows helper: audio, brightness, radios, Bluetooth, power mode, media keys |
| `helper/index.js` | Compiles and runs the helper; only lets known command shapes through |

## Known limits

- Listing Wi-Fi networks needs location access for apps on Windows 11 24H2 and later. The panel shows a button for that setting.
- Connecting to a new Wi-Fi network or a Bluetooth device opens Windows Settings, because Windows has no simple public API for either.
- `netsh` output is parsed in English.
- The hot zone avoids the window buttons, but it shares the top edge with browser tabs. It can be turned off from the tray menu.
- The panel does not appear in screenshots or screen shares, because the glass background captures the screen behind it.

## Credits

The approach of compiling a C# helper at runtime with Windows' own compiler, and waiting on WinRT calls without the SDK, the glass rendering, the colours and the springs come from [island](https://github.com/yatinannam/island) by yatinannam (MIT).
