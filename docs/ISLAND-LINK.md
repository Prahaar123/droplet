# droplet and island: how they connect

The spec for island's side. droplet's side is built. Each app works without the other, and neither installs, configures or controls the other. All they do is open each other's settings, and droplet tells island when Wi-Fi or a Bluetooth device connects.

"MUST" marks what the other side relies on. Line references are to island 1.1.0.

## 1. Connection events (droplet to island)

### Transport

The named pipe island already listens on for Claude Code (`activity/hub.js`, `pipeName()`):

```
\\.\pipe\island-<user>      <user> = the Windows user name, lower case, every character except a-z and 0-9 replaced by _
```

droplet's helper opens it write-only, sends **one line per connection** and closes it. It never reads. Before writing it makes the checks `islandctl.cs` makes:

- the pipe is opened with `SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION`, so the server can see who droplet is but not act as it;
- the process serving the pipe has to run as the same Windows user, or nothing is sent.

No pipe: nothing happens, no retry, and nothing is kept for later. A busy pipe is waited for up to 500 ms.

### Message

One line of UTF-8 JSON, ended by `\n`:

```json
{"v":1,"src":"droplet","event":"Connection","kind":"wifi","name":"Home_5G","connected":true,"t":1798131600000}
```

| Field | Type | Value |
|---|---|---|
| `v` | number | `1`. Ignore the line if it is anything else. |
| `src` | string | `"droplet"`. Claude Code's lines have `"claude"`. |
| `event` | string | `"Connection"`. Ignore others: there may be more later. |
| `kind` | string | `"wifi"` or `"bt"` |
| `name` | string | The network's or device's name. **Text from outside**: anyone can name a network, so show it only as text (`textContent`, never `innerHTML`) and cut it, say at 60 characters. Wi-Fi names are at most 32 bytes, Bluetooth names at most 248. |
| `connected` | boolean | `true`: connected. `false`: disconnected. |
| `t` | number | When it was sent, in ms since 1970 (UTC) |

Unknown extra fields MUST be ignored.

### When one is sent

- Not for what is already connected when droplet starts.
- Connected: after the link has held for 0.2 s, and once per connection: not again until its "disconnected" has been sent.
- Disconnected on purpose: at once. That is Wi-Fi or Bluetooth switched off (in droplet, in Windows or with airplane mode), Wi-Fi disconnected in droplet or in Windows, and a Bluetooth device disconnected or removed in droplet.
- Any other disconnect: after 0.5 s, and not at all if the link is back by then. A Bluetooth device disconnected in Windows' own settings, or switched off itself, is here too: Windows does not say why it went.
- So switching Wi-Fi off and on gives a "disconnected" and then a "connected", often only a few seconds apart. Both are meant to be seen.
- Moving to another network from droplet gives only the "connected" of the new one, unless there is no link for more than 0.5 s. From Windows' own list it can give both: when Windows starts to disconnect it does not say that another network follows.

droplet 1.0.0 waited 5 s and 0.7 s. Measured on one PC in 1.0.1, from Windows' own notification to the line in the pipe: Wi-Fi disconnected on purpose under 20 ms, Bluetooth switched off 2 ms, Wi-Fi connected about 0.21 s, Bluetooth connected about 0.27 s.

### What island has to change

1. `activity/hub.js`, `onLine`: it drops every line whose `src` is not `"claude"`. Take a line with `v === 1`, `src === 'droplet'` and `event === 'Connection'` before that check. Validate every field as above, then queue a peek: icon, name, "Connected" or "Disconnected".
2. The hub only runs while Claude Code is on in the settings (`main.js`, line 455). It has to run when Claude Code **or** the new setting is on, and Claude's lines still have to be ignored while Claude Code is off.
3. A new setting, for example "Wi-Fi and Bluetooth from droplet", shown when droplet is installed (section 3).
4. The peek follows the rules the other peeks have: held while a fullscreen app or Do Not Disturb is on. Held for long it is stale; better dropped than shown late.

### Trying it

No need to switch Wi-Fi off. droplet's helper sends a single message as if it had happened:

```powershell
.\ccd.exe --test-event wifi "Home_5G" 1     # wifi|bt, name, 1 connected or 0 disconnected
.\ccd.exe --test-event bt "Headphones" 0
```

It prints `sent`, `island is not running`, `refused: the pipe is not this user's`, `not sent` or `busy`. It is in droplet's `resources` folder, or in `helper\bin` of a development copy. With `ISLAND_PIPE` set to a pipe path it uses that one, like `islandctl.exe`.

## 2. Links to droplet

```
prahaar-droplet://open                    opens the panel
prahaar-droplet://settings                opens droplet's settings in the middle of the screen
prahaar-droplet://settings?x=100&y=200    opens them with their top left corner there
```

- `x` and `y`: whole numbers, at most five digits, a minus allowed, both or none, in this order.
- They are **DIP**, the unit of Electron's `getBounds()` and `getContentBounds()`, not physical pixels. They can be negative on a screen left of or above the main one.
- The window opens on the nearest screen, and its top edge stays at `y`, also when the page changes its height. If the page is too tall for the room below, the window gets shorter and scrolls (since 1.0.1; before, it moved up). It moves only as far as needed to be on the screen sideways, and up only when fewer than 240 px would be left. With display scaling it can end up 1 px off.
- Its width is 360, the same as island's (`SETTINGS_W`).
- Anything else is ignored, extra parameters included. A link never changes a setting.
- If droplet is not running the link starts it, and nothing else: "Start with Windows" stays as it was.

## 3. How island detects droplet

The link's registration is the test, for the installer and the Store package alike. In the main process:

```js
const dropletInstalled = () => app.getApplicationNameForProtocol('prahaar-droplet://') !== '';
```

Ask when the settings open and don't store the answer. It stays true when Control Center is switched off in droplet: then it is installed but not running, and the link starts it.

The tab in island's settings:

- **Installed:** open droplet's settings where island's are, then hide island's.

  ```js
  const { x, y } = settingsWin.getContentBounds();
  shell.openExternal(`prahaar-droplet://settings?x=${x}&y=${y}`);
  setTimeout(hideSettings, 150); // after droplet has been asked, or Windows may not let it take the focus
  ```

- **Not installed:** a short text and a button that opens droplet's download page, `https://github.com/Prahaar123/droplet/releases/latest`, later its Store page. Don't download or start an installer.

## 4. Links to island: opening its settings at a position

droplet already uses this as soon as island registers it. Until then droplet starts island a second time, which opens the settings in island's own corner.

```
yatin-island://settings                   as a click on the tray icon
yatin-island://settings?x=100&y=200       with its top left corner there
```

The same format, units and rules as in section 2. Websites can call it too, so island MUST accept only this and ignore everything else, and MUST NOT change a setting or run anything because of it. `link.js` in droplet does exactly this and can be copied (MIT); change the scheme and leave out `open`.

### Registering

- **Installer:** a custom NSIS script, as droplet's `build/installer.nsh`. It writes `HKCU\Software\Classes\yatin-island` with an empty `URL Protocol` value and the command `"<exe>" -- "%1"`, and deletes the key when island is uninstalled (not when it is updated). The `--` keeps a link from being read as a switch.
- **Store:** in `store/extensions.xml`:

  ```xml
  <uap:Extension Category="windows.protocol">
    <uap:Protocol Name="yatin-island"><uap:DisplayName>island</uap:DisplayName></uap:Protocol>
  </uap:Extension>
  ```

### Opening

1. `app.on('second-instance')` in `main.js`: look for the link in `argv` before the last branch. A link that is not valid does nothing; it must not fall through to `showSettings()`. The branch that ignores a start by the other build (`sameProgram`) should not apply to links: Windows starts whichever build registered it.
2. When island was not running, the link is in `process.argv` instead. Handle it once `ready`.
3. `showSettings(at)` and `placeSettings(at)`: with `at`, take `screen.getDisplayNearestPoint(at).workArea` and use

   ```js
   x: Math.max(work.x, Math.min(at.x, work.x + work.width - w)),
   y: Math.max(work.y, Math.min(at.y, work.y + work.height - h)),
   ```

   in place of the tray's corner. Keep `at` until the window is hidden: `placeSettings()` runs again whenever the page reports a new height, and would otherwise jump back to the corner. Forget it when the window hides, so the tray icon opens it in its usual place.
4. The blur right after showing is already ignored for 400 ms, which also covers droplet's window closing.

### How droplet finds island

In this order: the `yatin-island://` registration; the Store package's folder `%LOCALAPPDATA%\Packages\yatinannam.islandbyyatin_gvmabxtm8ysjr`; `%LOCALAPPDATA%\Programs\island\island.exe`. If one of these changes, `island.js` in droplet has to follow. If none is there, the tab shows a description and a button to island's page in the Microsoft Store.
