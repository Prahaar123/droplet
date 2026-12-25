# Security policy

## Supported versions

Only the latest release receives fixes.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Report it privately on GitHub: *Security* tab, *Report a vulnerability* ([private reporting](https://github.com/Prahaar123/droplet/security/advisories/new)). Include the version, your Windows build, the steps and what you saw.

## What droplet accesses

It runs as you, without administrator rights.

| Area | Access |
|---|---|
| Helper | `ccd.exe`, shipped next to the app, started with it and ending with it. It does everything below that Electron can't. It takes one-line commands from the app only, and opens no port or pipe |
| Wi-Fi | Windows' Native Wifi API: list, join, leave and forget networks, for your account. A password goes to the helper over its standard input and to Windows in memory: never on a command line, in a file, a log or an error message |
| Bluetooth | Windows' own APIs to find, pair, connect and remove devices. It searches only when you press the button |
| Sound, brightness, power mode, hotspot, radios | Read while the panel is open, changed when you use the control |
| Registry (GitHub edition) | Reads and writes Windows' theme values and its Night light record. Its own `Run` value with *Start with Windows* on. The installer registers the `prahaar-droplet` link; at a start droplet registers it again if nothing opens it any more. Uninstalling removes it. All for the current user |
| Screen content | Only with the *Glass* background: the area behind the open panel, or Dragnote's drop and note, in memory |
| Mouse | Dragnote takes the mouse in the 6 x 6 px of each screen's top left corner. Once the cursor has touched those, it takes it on the visible bulge too, about 40 x 40 px, until 150 ms after the cursor has left. No mouse hook. Twice a second the helper looks at the size and frame of the window there, not its title or content, to see whether it is fullscreen |
| Keyboard focus | Opening the note or a password field brings that window forward, also when Windows would refuse: the helper joins the front app's input for a moment, or presses a key that doesn't exist. It reads nothing typed there. Only the main process can ask for this, no page. Closing gives the keyboard back |
| Clipboard | Read only when the *Save to Rough* hotkey is pressed, text only, up to 200,000 characters. The helper locks the clipboard, looks for the marks that say "private" (`ExcludeClipboardContentFromMonitorProcessing`, `Clipboard Viewer Ignore`, `CanIncludeInClipboardHistory` = 0, `CanUploadToCloudClipboard` = 0) and reads the text only without them. Only the main process can ask for this, no page. Written only when a result in Rough is clicked, and only a number |
| Keyboard | Three hotkeys, two of them Dragnote's. Esc, only while a drop is being dragged. With *Win+A* on (off by default), a low-level keyboard hook that looks only for that combination |
| Files | `%APPDATA%\droplet`: settings, Dragnote's notes as plain, unencrypted text (`notes`), its last tab and place (`dragnote.json`), and in the GitHub edition when it last looked for an update. The Store edition keeps all of this in its package folder, unless `%APPDATA%\droplet` was already there |
| Network (GitHub edition) | One HTTPS request a day at most to `api.github.com/repos/Prahaar123/droplet/releases/latest`, which can be turned off. Only the version number in the answer is used; the *Download* button opens a fixed address in your browser. The Store edition makes no requests |
| Links | `prahaar-droplet://open` and `prahaar-droplet://settings?x=…&y=…` open a window. Any website can call them, so they do nothing else, and everything that is not exactly this is ignored |
| island | One line of JSON to `\\.\pipe\island-<user>` when Wi-Fi or a Bluetooth device connects or disconnects ([docs/ISLAND-LINK.md](docs/ISLAND-LINK.md)). Only to a program of the same Windows user, which can see who called but not act as them |

*Control Center* off in the settings removes the startup entry and quits, Dragnote included: no process, helper or keyboard hook stays.

## Hardening

- The pages run with `contextIsolation` and `sandbox`, without `nodeIntegration`, and load only local files.
- Whatever a page sends the helper has to match a fixed list of commands (`helper/index.js`). The names of networks and devices are shown as text, never as HTML.
- The built app can't be used to run other code: Electron's `runAsNode`, `NODE_OPTIONS` and `--inspect` are off, and its code is loaded only from its own archive, whose integrity is checked.
- The panel and Dragnote are left out of screenshots, recordings and screen shares. For Dragnote this can be turned off.
- Note text is put on the page as text, never as HTML, and never into an error or a log. Its maths has its own small parser: nothing written in a note is ever run.
- The panel's page can open only Dragnote's two pages, by exact address, and those can't go anywhere else.

## The installer is not signed

So Windows SmartScreen may warn when you run it. Download it only from this repository's Releases page. Every release asset there shows its SHA-256; compare it with `Get-FileHash droplet-setup-<version>.exe`.
