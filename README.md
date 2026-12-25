# droplet by prahaar

A Control Center for Windows, inspired by macOS and One UI. It falls from the top of the screen as a water drop and spreads into a panel. When you close it, it pulls back into a drop and rises into the screen edge.

| Dark | Light | Wi-Fi | Sound |
|---|---|---|---|
| <img src="docs/screenshots/main-dark.png" width="200" alt="The panel in dark mode"> | <img src="docs/screenshots/main-light.png" width="200" alt="The panel in light mode"> | <img src="docs/screenshots/wifi.png" width="200" alt="The Wi-Fi page"> | <img src="docs/screenshots/sound.png" width="200" alt="The Sound page"> |

*Pictures with sample data.*

## What it does

- **Wi-Fi:** switch it on and off, see the networks in range, join, leave and forget them.
- **Bluetooth:** switch it on and off, find and pair devices, connect and disconnect headphones and speakers.
- **Brightness and sound:** one bar each. Behind them: every screen, every app's volume, and the output device.
- **Four round buttons** of your choice: Power mode, Night light, Hotspot, Screen snip, Keep awake, Lock PC, Calculator.
- **Dark mode** for Windows, beside the brightness bar.
- **Dragnote:** a notepad you pull out of the top left corner. [More below](#dragnote).
- **Your look:** solid or glass, dark or light, six accent colours.

It works alone, and connects with [island](https://github.com/yatinannam/island), a Dynamic Island for Windows, when both are installed.

## Install

1. Download `droplet-setup-<version>.exe` from the [Releases page](https://github.com/Prahaar123/droplet/releases/latest).
2. Run it. It installs for your account only and needs no administrator.

**The installer isn't signed**, so Windows may show "Windows protected your PC". Choose *More info*, then *Run anyway*. To be sure you have the right file, compare its SHA-256 with the one in the release notes:

```powershell
Get-FileHash .\droplet-setup-*.exe
```

If Smart App Control is on, Windows blocks unsigned installers and there is no Run anyway option. Please don't turn it off just for droplet.

To open droplet, press **Ctrl+Alt+C** or click its tray icon. If your taskbar hides itself, you can also rest the cursor on the top edge of the screen, just left of the window buttons. Move the cursor away, click elsewhere or press Esc to close it. Right-click the panel or the tray icon for the settings.

## Dragnote

<img src="docs/screenshots/dragnote.png" width="640" alt="Dragnote's two tabs: Rough with sums and their results, Important with checkboxes">

A notepad in the top left corner. Touch the corner, drag the drop out and let go: it spreads into a note. A click elsewhere puts it away, unless it is pinned. Ctrl+Alt+N opens it too. Everything is saved as you type.

- **Rough** does quick maths: `2^10 =`, `450 + 18% =`, `₹500 + 200 =`, and `total =` adds up the lines above it. Click a result to copy it. Ctrl+Alt+R adds the text you copied last, without opening the note; a tiny drop in the corner says it is saved.
- **Important** has checkboxes: type `[]` and a space at the start of a line.

Notes are plain, unencrypted text files on your PC, so don't keep passwords in them. Uninstalling leaves them in `%APPDATA%\droplet\notes`. Dragnote and its hotkeys can be changed or turned off in the settings.

## Privacy

droplet collects nothing. Once a day at most it asks GitHub for the latest version number, and only tells you about it; you can turn that off. More in [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## Known limits

- Made and tested on one Windows 11 PC. Windows 10 is untested.
- Not tested yet: open, WPA3 and company Wi-Fi networks, Bluetooth PIN prompts, external monitors, more than one screen, and a taskbar on the left, right or top. [Tell me](https://github.com/Prahaar123/droplet/issues) how it goes.
- Company (802.1X) Wi-Fi networks open Windows Settings instead.
- Only Bluetooth audio devices can be connected from here. Windows lets others, such as mice, connect only from the device.
- On Windows 11 24H2 and later, listing Wi-Fi networks needs location access for apps. The panel has a button for that setting.
- Night light has no official Windows API, so a Windows update could break that button.
- The panel is missing from screenshots and screen shares, on purpose: the glass background would otherwise capture itself.
- The top edge is shared with browser tabs. You can turn that way of opening off.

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
| `note/` | Dragnote: the corner and the drop, the note, its files, the maths |
| `panel.html`, `panel.css`, `panel.js` | The Control Center UI, plus a mock backend for browser preview |
| `settings/` | The settings window, the settings file and its checks, buttons and accent colours |
| `helper/ccd.cs` | Windows helper: audio, brightness, radios, Bluetooth, power mode, media keys |
| `helper/index.js` | Compiles (in development) and runs the helper; only lets known command shapes through |
| `edition.js` | GitHub or Microsoft Store: what differs |
| `link.js`, `island.js`, `update.js` | The `prahaar-droplet://` links, finding island, the update notice |
| `docs/ISLAND-LINK.md` | How droplet and island connect |
| `build/`, `store/`, `scripts/` | Installer, Store package, icons, screenshots |

## Credits

The glass, the springs, the colours and the way the C# helper is built come from [island](https://github.com/yatinannam/island) by yatinannam (MIT).

## License

[MIT](LICENSE)
