# droplet by prahaar

A macOS-style Control Center for Windows. It falls from the top of the screen as a water drop, splashes, and spreads into the panel. On close it pulls back into a drop and rises into the screen edge.

It works alone, and links up with [island](https://github.com/yatinannam/island) when both are installed. Built with Electron and a small C# helper.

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
| Keep awake, Lock PC, Calculator, Screen snip | `powerSaveBlocker`, `LockWorkStation`, `ms-` links | Work; locking itself not tried |
| Night light | Windows' own registry record (no API exists) | Works on Windows 11 |
| Hotspot | `NetworkOperatorTetheringManager` | Works on Windows 11 |
| Droplet animation, panel UI | `droplet.js`, `glass.js`, `panel.*` | Works on Windows 11 |

## Install

Download `droplet-setup-<version>.exe` from the [Releases page](https://github.com/Prahaar123/droplet/releases) and run it. It installs for your account only and needs no administrator. It isn't signed, so Windows may show "Windows protected your PC": *More info*, *Run anyway*.

Then press **Ctrl+Alt+C**, click the tray icon, or, if your taskbar hides itself, rest the cursor on the top edge of the screen just left of the window buttons. Moving the cursor away, clicking anywhere else or Esc closes it. Right-click the panel or the tray icon for the settings: look, accent colour, the four round buttons, position, hotkey, other ways to open, and an off switch.

droplet collects nothing: [PRIVACY.md](PRIVACY.md). What it accesses: [SECURITY.md](SECURITY.md).

## Build it

Windows 10 or 11 and [Node.js](https://nodejs.org). The C# compiler comes with Windows.

```powershell
npm install
npm start            # run it; the helper is compiled the first time
npm test
npm run dist         # the installer, in dist\
npm run dist:store   # the Microsoft Store package, in dist\store\
```

The Store edition leaves out Dark mode and Night light, which can't work inside a Store package.

Open `panel.html` straight in a browser to preview the animation and UI on sample data.

## Files

| File | What it does |
|---|---|
| `main.js` | Window, tray, hotkey, the top-edge hot zone, closing on click-away |
| `droplet.js` | The liquid's motion, reusable: `origin: 'top'` or `'bottom'` |
| `glass.js` | Paints the liquid as blurred glass (island's pipeline) |
| `panel.html`, `panel.css`, `panel.js` | The Control Center UI, plus a mock backend for browser preview |
| `settings/` | The settings window, the settings file and its checks, buttons and accent colours |
| `helper/ccd.cs` | Windows helper: audio, brightness, radios, Bluetooth, power mode, media keys |
| `helper/index.js` | Compiles (in development) and runs the helper; only lets known command shapes through |
| `edition.js` | GitHub or Microsoft Store: what differs |
| `link.js`, `island.js`, `update.js` | The `prahaar-droplet://` links, finding island, the update notice |
| `docs/ISLAND-LINK.md` | How droplet and island connect |
| `build/`, `store/`, `scripts/` | Installer, Store package, icons |

## Known limits

- Listing Wi-Fi networks needs location access for apps on Windows 11 24H2 and later. The panel shows a button for that setting.
- Company (802.1X) Wi-Fi networks open Windows Settings. Windows lets apps connect only audio devices over Bluetooth.
- The hot zone avoids the window buttons, but it shares the top edge with browser tabs. It can be turned off in the settings.
- The panel does not appear in screenshots or screen shares, because the glass background captures the screen behind it.

## Credits

The approach of compiling a C# helper at runtime with Windows' own compiler, and waiting on WinRT calls without the SDK, the glass rendering, the colours and the springs come from [island](https://github.com/yatinannam/island) by yatinannam (MIT).
