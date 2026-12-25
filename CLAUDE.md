# droplet: notes for Claude Code

A macOS-style Control Center for Windows (Electron + a C# helper compiled with Windows' own csc.exe). It drops from the top of the screen as a water drop and spreads into the panel. Public name: **droplet by prahaar**.

**droplet is its own app (decided 2026-12-25, this replaces the plan to port it into island).** It and [island](https://github.com/yatinannam/island) each work alone, and connect when both are installed: a tab in each other's settings, and droplet's Wi-Fi and Bluetooth events as island's peeks. The owner makes island's side in a pull request there, from `docs/ISLAND-LINK.md`. `C:\Projects\island` is for reading only. Much of the look, the numbers and some code come from island (MIT), so its names stay in the notes below.

The owner works in Windows PowerShell, not WSL.

## Status

- Five rounds of feedback are built, then the own app round below. Where rounds differ, the later one wins.
- Checked on real hardware (Windows 11, Intel Wi-Fi and Bluetooth audio): brightness, dark mode, night light, hotspot, both radio switches, leaving and rejoining a saved Wi-Fi network, a wrong password, disconnecting and reconnecting headphones, Screen snip, Win+A, the events, the settings window, a hotkey that is taken.
- **Not tested:** joining a new network with the right password, open, WPA3 and 802.1X networks, Forget; pairing, PIN prompts and removing a Bluetooth device; a taskbar that is really visible, or on the left, right or top (tested with a pretended taskbar state); more than one screen; external monitors (DDC/CI); really locking the PC (only that the right command is run); that Keep awake keeps the screen on (something else on the test PC already did); starting with Windows after a real sign-in (only the registry entry). Volume, mute, output device and power mode were only tried with their current values.
- `panel.html/css/js`: built to the redesign, then restyled by the second round. `docs/panel-redesign-draft.html` is the old draft.

## Redesign the owner asked for

Reference: macOS Tahoe Control Center (Wi-Fi/Bluetooth pills, round buttons, Display and Sound sliders).

- Simple and aesthetic, little text. No header (no date or battery).
- macOS style: floating, fully rounded pills and circles with a soft rim highlight. No boxy cards. The background does not need to be transparent; a solid, slightly glassy dark (and light) panel is fine.
- No music controls.
- Main page: Wi-Fi pill, Bluetooth pill (icon circle: white with accent icon when on), a row of round buttons (Keep awake, Power mode, Night light, Hotspot), a Display module with one Mac-style slider (thin track, white knob), and a Sound module with one slider and a small output button.
- Clicking Wi-Fi, Bluetooth, Display or Sound opens **its own page** that slides in (back button, toggle switch in the header), never expands the main page. Wi-Fi page: networks. Bluetooth: paired devices. Display: a slider per screen. Sound: output devices and per-app volume.
- The liquid follows the panel's height when pages change (`drop.resize`, already wired through a ResizeObserver).

## Second round of feedback (2026-12-24): decisions

Where this differs from the section above, this wins. Later rounds below win over both.

- **Look:** inspired by Tahoe's Liquid Glass, not a copy; bright, with specular rims. `glass.js` is island's pipeline (`desktopCapturer` at 1/3 size and 15 fps, blur 22, luminosity layer, tint, noise) with island's material colours at transparency 70 (island's default is 35) to be brighter. The panel is the glass; the modules are lighter fills on it with a 1 px rim, brightest along the top edge.
- **Content protection is on** (as in island), or the glass would blur its own picture. So the panel is missing from screenshots, recordings and screen shares.
- **Colours** are island's CSS variables. On purpose different: dark `--label-2` is 0.74 (0.62 was too faint on clear glass), light uses island's `--song-2`. "On" is a white circle with an accent icon in dark, an accent circle with a white icon in light, where white would vanish. Windows' accent colour is no longer used. Theme follows the taskbar (`SystemUsesLightTheme`), and the panel is solid when transparency effects are off, like island.
- **Hot zone:** 150 to 540 px from the right edge, 3 px high, 150 ms dwell (island's `openDelay`). Within 40 px of the top edge in that range, the edge bulges where the drop will come from, more as the cursor gets closer (`drop.hint`).
- **Closing by clicking elsewhere:** the helper polls `GetAsyncKeyState` on its own thread while open (`mouse 1|0`, reports `down`); main closes if the cursor is outside `panelRect`. `blur` stays as a second way.
- **The window stays shown** while closed: transparent, click-through, `type: 'toolbar'` (not in Alt+Tab), `CalculateNativeWinOcclusion` off, background throttling on. island found that hiding kills input and occlusion stalls the open. The one exception: when it had the focus, a close hides it and shows it again at once, because `win.blur()` does not give the focus back (checked: focus returns, the input child window stays visible). The window takes the mouse only while the cursor is over the panel or a slider is dragged (`hold`).
- **Speed:** measured in the app at 60 fps from the open message: usable at 140 ms, 95% of its size at 210 ms, closed in 190 ms. The drop lands just inside the panel's top edge and spreads from there. The spread uses the damping ratio of island's open spring (240/21), stiffer because the drop has used up 90 ms by then.
- **Round buttons:** on hover they shrink to 0.94 and their name fades in below, no delay, no tooltips. The wrapper `.orbit` holds the hover, so a shrinking button never slips from under the cursor.
- **Hover pop:** pills 1.04, modules and slider rows 1.03, press 0.96, with island's open and close springs as CSS `linear()` (`--pop`, `--press-in`). Slider tracks go from 5 to 9 px. A module does not shrink while its slider is dragged, or the track would move under the cursor.

## Third round (2026-12-24): decisions

- **Style:** a mix of One UI and macOS, minimal. The main card stays **340 x 332**; `#page-main` has a fixed height.
- **Background:** setting `look`, `solid` (default) or `glass`. Solid is island's: `#000` dark, `#f2f2f4` light, 1 px hairline, flat tiles. No screen capture in solid. Content protection stays on in both.
- **Closing:** when the cursor leaves the panel plus 10 px for 120 ms (island's `LEAVE_PAD` and `closeDelay`), never during a drag. Exceptions, so it does not close under the user: the way from the hot zone to the panel counts as inside; opened with the hotkey or tray, the cursor has to come to the panel first; a shorter page that leaves the cursor outside waits until it is back in. A click elsewhere still closes.
- **Speed is island's:** the panel's size follows spring 240/21 on open and 560/48 on close from the moment it is asked, and the drop joins that curve when it lands (`droplet.js` `_join`). Content fades like island's `.content`. Same stopwatch on both pages: open 95% at 190-198 ms (island 191-204), gone after a close at 322-335 ms (island 354-376).
- **Bars** (`makeBar`): One UI, 60 px, the fill comes from the left with the symbol inside it, no labels, no knob. Tap the symbol: opens the Display or Sound page (on the Sound page it mutes that app). Dragging from the symbol moves the value by the distance, no jump. Master mute is the round button at the top of the Sound page.
- **Dragging brightness** hides everything but that bar (`.seeing`), card at 5% opacity; it all springs back on release.
- **Brightness lag**, pointer to the level Windows reports, in the app: median 34 ms before, 8 ms after; every level shown instead of 16 of 39. `Dimmer` has its own thread, a kept `WmiMonitorBrightnessMethods` object, timeout 0, a value every 16 ms, latest wins. **Don't use the driver ioctl** (`\\.\LCD`): faster, but Windows does not notice it and then ignores real changes.
- **Round buttons:** Power mode, Night light, Hotspot, Dark mode; Keep awake is gone. Night light is also beside the brightness bar, as asked; both buttons show the same state.
- **Night light** has no API: `Night` rewrites Windows' own registry record. If the record looks unfamiliar, the button opens Settings instead. **Hotspot** works unpackaged through `NetworkOperatorTetheringManager`; without a connection to share it opens Settings. **Dark mode** sets both the apps and the taskbar theme and broadcasts `ImmersiveColorSet`.
- Screenshots: `docs/screenshots/`, from the browser preview with sample data. Look at each one before calling it done.

## Fourth round (2026-12-24): decisions

- **Layout:** Dark mode sits beside the brightness bar; the round buttons are Power mode, Night light, Hotspot, Screen snip. Pills and bars are 60 px high, all six small circles 48 px (6 px of pill around them). All round buttons live in `.orbit`: shrink, name below. The gaps between the rows are 22 px because the names need 15.
- **Dragging brightness:** the card is at 0% now, not 5%.
- **Long pages** grow to the screen's height; `.scroll` fades whichever edge cuts something off, and its 4 px scrollbar shows only while scrolling. The Wi-Fi list stops at 444 px.
- **Screen snip** waits for the panel's last frame (`afterClose` in `main.js`).
- **Wi-Fi** (`Wlan` in `ccd.cs`, Native Wifi API; `wifi.js` and netsh are gone). Networks are named by the hex of their SSID. The password travels page, main, helper stdin (base64), profile XML in memory, and nowhere else: keep it out of messages, errors and logs. One attempt at a time; a profile it created is deleted if it fails, is replaced, or the app quits halfway (`Undo`), and a saved profile whose password was replaced is put back. Wrong password arrives as reason `48005`, not the documented `48014`. Only 802.1X networks open Settings; the "Settings…" links at the bottom of the pages stayed.
- **Bluetooth** (`Bt`, `BtAudio`): connect and disconnect ask the audio driver (`KSPROPERTY_ONESHOT_RECONNECT` / `DISCONNECT`). Endpoints are matched by container ID, because with Intel's audio offload they hang on Intel's driver and carry no Bluetooth address. Its disconnect stops the sound but can leave the link up, so `IOCTL_BTH_DISCONNECT_DEVICE` follows. Other device types say in their row that they connect only from the device. Searching starts only on a click: it can make Bluetooth audio stutter. `DeviceInformation` from a list says "not paired" even when it is; `CreateFromIdAsync` tells the truth.
- **Remove and Forget** need a second press.
- **Staying open:** the page tells main (`pin`) while a password field has the focus or a pairing question is open. Afterwards, with the cursor elsewhere, the panel waits for it to come back once.

## Fifth round (2026-12-24): decisions

`docs/reference` has the One UI screenshots. It is in `.gitignore` because it shows real network and device names: never commit it or copy those names.

- **Bars near zero:** w is the distance from the bar's left edge to the end of the fill, H the bar's height. The left side always stays on the pill's curve (the bar's `overflow` cuts it); the right corners go from H/2 at w = H to 0 at 0.2 H (`--end`). Fill, ball and dark symbol share `--w` and `--end`, so they are one shape at rest and while dragging. The end of the fill is under the cursor, one to one, down to 0; under half a percent counts as 0.
- **Bar look:** gradient from grey to near white (dark), grey to near black (light). Symbol: dark on the fill, dim on the track, full at 0, the sun orange from 95%. The volume bar shows the Bluetooth symbol when the output is a Bluetooth device (`bt` in the helper's `audio` message).
- **Night light:** Windows ignores a record whose whole-second timestamp is not newer than its own, while the registry already says otherwise. `Night` writes at most once in 1.05 s, always the last wanted state, with max(now, last + 1). It also watches the key, so a change made elsewhere reaches the button. To test, compare with the "Turn on/off now" button in Windows Settings, not with the registry.
- **Accent** (`settings/options.js`): `--accent` and `--on-accent`, used for everything that is on, switches, selected rows, main buttons and focus rings. Mono is the default. `accent()` shifts any colour until it has 4.5:1 on the tiles, and picks black or white to go on it. This replaces the older rules for "on" colours.
- **Settings window** (`settings/`): `store.js` (defaults, checks, file), `window.js`, `settings.html` + `page.js` (island's look), `options.js` (buttons and accents, also used by the panel). It knows nothing of the panel; `main.js` gives it a `host`.
  - Opening it, from anywhere, does not open the panel; one that is open stays. The panel comes out only for a change that can be seen on it (`SEEN` in `store.js`: background, transparency, theme, accent, buttons, position), without taking the focus, beside the settings if it would lie over them (`stepAside`), and closes with them. A click elsewhere or Esc closes both.
  - It is shown only after the page has drawn and reported its height; before that, the "shown" message is lost and the window stays blank.
  - Hotkeys need two of Ctrl, Alt and Shift, or one with an F key, so Ctrl+C can't be taken from every app. A taken one is refused and the old one stays.
  - Theme sets `nativeTheme.themeSource`; the Dark mode button still switches Windows itself.
- **Round buttons:** always four, from seven. The ones with `run` start something in `main.js` (`RUN`) after the panel is gone. Keep awake lasts until droplet quits.
- **Start with Windows** has to register `electron.exe <project dir>` while unpackaged (`loginItem`), or it starts a bare Electron.

## Own app round (2026-12-25): decisions

- **Two editions** (`edition.js`, as island): GitHub installer and Microsoft Store. The Store one has no Dark mode and no Night light anywhere (inside a package their registry writes stay private): the Display button is beside brightness, Keep awake replaces Night light, the helper is compiled with `STORE`, which leaves their code out, and `helper/index.js` refuses their commands. To try it unpackaged: `$env:DROPLET_EDITION = 'store'; npm start`.
- **Links** (`link.js`): `prahaar-droplet://open` and `://settings?x=&y=`, in DIP. Any website can call them: they only open a window, never change a setting, and anything that is not exactly this is ignored. Keep it that way. The installer registers them. The installed GitHub edition also puts the registration back at every start, but only if nothing opens the link (`restore` in `link.js`): the Store edition or another copy that has it keeps it, and the uninstaller removes it. A development copy never registers it.
- **Tabs:** Island, then Control Center (island's order), at the top of the settings, which open on Control Center and are 360 wide like island's. `island.js` finds island by its link (which it does not have yet), its Store package or its installer. Until the installed island takes a position (its `control-center` branch does), its settings open in its own corner. Opened at a position, the top edge stays there and the window gets shorter instead of moving up (`placeAt` in `link.js`). Never download or run an installer.
- **Control Center off** removes the startup entry and quits. Nothing may stay behind: the helper leaves when its stdin closes, after 5 s by force.
- **Updates** (`update.js`, GitHub edition): asks GitHub at most once a day, also counting failures, and only shows a notice whose button opens the fixed releases page. No auto-install.
- **Packages:** `npm run dist` (installer in `dist/`) and `npm run dist:store` (`dist/store/`). `build/bin` has the helpers, compiled while building; a packaged app never compiles. The identity in `build/store.js` is a placeholder. Neither is signed. The PC's 7-Zip complaint about symbolic links while building the Store package is harmless.
- **Store package tested (2026-12-25, 1.0.1, registered unpacked in Developer Mode, then removed):** reading and changing sound, brightness, power mode and hotspot, both radios, leaving and rejoining a saved Wi-Fi network, disconnecting and connecting headphones, glass, the link (also as a cold start), hotkey, hot zone, Win+A, Keep awake, snip, calculator, the startup task on and off, Control Center off, a first start without a profile, and the messages to island. Not tested there: Lock PC, pairing, new networks, a real sign-in start, Windows' location prompt, pressing the tray icon. With both editions registered, Windows gave the link to the package. Removing the package also takes the installer's registration (`HKCU\Software\Classes\prahaar-droplet`) with it, so the GitHub edition restores it (Links, above).
- **Left for the Store:**
  1. The real identity from Partner Center in `build/store.js` (name, publisher, publisher display name). The owner sends it.
  2. One more `npm run dist:store` with it. The Store needs no signature from us. The owner submits.
  3. Try what was not tested in the package (the list above), best in the private-audience version from the Store: that is also the first real install and update.
- `docs/store-listing.md` is what goes into Partner Center. Its pictures come from `npm run store:screenshots` (`docs/store/`), with neutral names and only what the Store edition has. Dragnote's is drawn from the real `note.html` with the made-up text in `scripts/note-preview.js`, and cut out for the README (`docs/screenshots/dragnote.png`). No Apple or other brand names in the listing or in `package.json`'s description, which ends up in the package.
- **Privacy:** sample names only in code, tests and screenshots (Home_5G, Library_WiFi). The history was rewritten on 2026-12-25 to the owner's GitHub no-reply address. Commit only with that address.
- Tests: `npm test`. A change to what droplet reads, stores or sends also has to change PRIVACY.md and SECURITY.md.

## Dragnote (branch `dragnote`, built 2026-12-25)

A notepad pulled out of the top left corner as a drop: tabs Rough (quick maths, Clear with Undo) and Important (checkboxes), Save to Rough, saved while typing, pin, move, size. **No more features after 2026-12-25** (owner's decision).

- **Text** (`files.js`): `userData\notes\rough.txt` and `important.txt`. Nothing typed may be lost: main has every change at once and writes within 0.4 s and before closing. Clear first copies to `*.cleared.txt`, Undo puts that above what was typed since. A file changed elsewhere is kept as `rough (2).txt`, one that isn't UTF-8 is shown as unreadable and never written. Last tab and place are in `dragnote.json`, so Reset to defaults doesn't touch them.
- **Never wait for `fsync` when saving:** it takes up to 100 ms and made the closing visibly late. It follows in the background.
- **Maths** (`maths.js`, only Rough): the result is only shown, never part of the text; a click copies it. Anything unclear shows nothing: `450 + 18% * 2`, mixed currencies (₹, Rs, Rs. and INR are one, shown as ₹). `total =` skips lines without a digit and shows nothing if one line is unclear ("5kg", "12:30", "milk -50") or another `total =` is in between, which would count twice.
- **Important** (`boxes.js`): `[ ]` and `[x]` in the file, ☐ and ☑ in the field, which are equally wide. Its text is shown by the copy behind the field (`.mirror`), the field's own is transparent; that is how a ticked line can be dim. No Clear and no Undo: an old `important.cleared.txt` just stays in the folder.
- **The field must grow with its copy** (`.page`'s `minmax(max-content, 1fr)`), or in a long note the text scrolls away from its results. `follow()` keeps the cursor in view. Test with more text than fits.
- **Ctrl+Z** (`history.js`): each tab has its own steps. The browser keeps one list for the page, so after switching tabs it undid the hidden one.
- **Save to Rough** (`saveCopied`, Ctrl+Alt+R): the helper (`Clip`) reads the clipboard once per press, checking for "private" and reading under one lock. While the note is open its page adds the text, otherwise main does: two writers would lose text. The tiny drop (`drip` in `pull.js`) only comes once it is on the disk; no drop means nothing was added. A held key adds once (same clipboard number within 1.2 s).
- **Clipboard in tests:** never the owner's. `test/clip.cs` runs in a window station of its own, which has its own clipboard; in the app stub `readClipboard` and `writeClipboard`.
- **Pin** lasts until the note closes. Esc and the hotkey close a pinned note too.
- **Hide from screen sharing** off makes the note solid, or the glass would blur its own picture.
- **Owner's decisions:** a click elsewhere always closes it unless pinned, saving first; an "Open notes folder" button; uninstalling the GitHub edition leaves the notes; PRIVACY.md says they are plain, unencrypted text; the Control Center off switch says that it turns off Dragnote too; a drag opens the note where it is let go, the hotkey where it last was.
- **The feel is approved (2026-12-25):** drop, neck, 60 px limit, opening and closing stay exactly as they are.
- **Windows** (`note/index.js`): the stage has the drop, 80 x 80 px in the corner, as big as the screen only while the drop moves (one row less, or it counts as fullscreen). Same top left corner, so growing never shifts the picture. The note has its own window, ready and hidden from the start (1 to 2 MB; made on the hotkey it came 30 to 60 ms late, and those keys went to the other app). The panel's page opens both (`host.open`, `options`, `created`), so all pages share one process; if it crashes, main saves the notes, reloads the panel and starts Dragnote again. They hand over while drawing the same shape. `pull.js` is the motion, a subclass of `Droplet`; the Control Center's own is pinned by a test.
- **The corner** (`bulge.js`, decided 2026-12-25): each screen has an invisible corner window that takes the mouse all the time, cut by `setShape` to 6 x 6 px. Touching those arms it: the bulge pops out and the window is cut to the same outline, about 40 x 40 px. Armed while the cursor is on it and 150 ms after. Unarmed, the bulge is only a faint hint and takes nothing, so a browser's first tab is never in the way. Never switch the corner on when the cursor is seen coming: a fast press is faster than the 16 ms tick. The stage's page opens these windows itself, so they share its process and it hears their pointer events without IPC. No hook, and not focusable.
- **A drag also has to be 50 px long** (`MOVED`), or a small one from the bulge's rim would pass the 60 px limit.
- **Fullscreen:** the helper is asked (`full x y`) for every screen twice a second, so the answer is there before the cursor. Until the first one the corner is off.
- **Keyboard** (`Front` in `ccd.cs`): `win.focus()` is refused when the last input went to another app, and Electron's `isFocused()` and the page's `hasFocus()` then still say yes. Only `GetForegroundWindow` tells. So the note is shown with `showInactive()`, still unseen, as soon as the drop is let go, and the helper brings it forward (`focus <hwnd>`), checks, and tries again: joined to the front app's input, then with a key that doesn't exist. Never `show()` or `focus()` before the helper has looked, or it doesn't know where to give the keyboard back. Text is loaded first, then the keyboard taken, so no key is lost under it. Refused for good: the note says so (`#lost`).
- **Closing gives the keyboard back** (`unfocus <hwnd>`), only if our window still has it: at once with Esc or the hotkey, a moment later after a click, whose app may still be coming forward. The panel does the same, and its password fields take the keyboard the same way, but only with the cursor on the panel: a late "wrong password" must not pull the user back.
- **Control Center at the top left:** its hot zone starts at 150 px and the bulge ends 40 px from the corner. The corner is off while its panel is open, its hot zone while a drop is dragged.
- **Idle cost** (three versions side by side, 30 s, own profiles): 162 MB private without Dragnote, 190 with the stage in its own process, 176 now. About 6 MB of the rest is in the GPU process and 5 in the shared page. CPU 0.9 to 1.5% of one core, within the noise.
- **Checked by the owner:** real Brave, with tabs and fullscreen. **Not tested:** more than one real screen, the notes folder inside the Store package (`realpathSync` should find it), a real shutdown with unsaved text, a real screen share.
- **Test with simulated input only. Never use the owner's real mouse or keyboard** (no `SetCursorPos`, `mouse_event`, `SendInput`, `keybd_event`): they are working on this PC, and test clicks once landed in their browser. Stub `screen.getCursorScreenPoint`, use `sendInputEvent`, and ask `WindowFromPoint` who would get a press. Testing the keyboard takes it for a moment: only while they are idle (`powerMonitor.getSystemIdleTime`), and give it back. This holds for all of droplet.

## Connection events, for island's peeks

The helper reports `{"type":"event","kind":"wifi"|"bt","name","connected"}` when Wi-Fi or a Bluetooth device connects or disconnects (`Events` in `ccd.cs`). What is connected at the start is not reported. The owner wants them fast:

- **On purpose: at once.** Radio off (`Radio.StateChanged`), Wi-Fi ended by Windows, a device disconnected or removed in droplet (`Leaving`). Wi-Fi is told by notification 20, "disconnecting", which comes 0.5 s before 21, "disconnected". Don't look for the reason in the notification: it is always 0. The WLAN-AutoConfig log has the real one but is up to 1 s late.
- **Any other drop: 0.5 s,** forgotten if the link returns. That includes a Bluetooth disconnect made in Windows Settings: Windows gives no reason.
- **Connected: 0.2 s,** once per connection. While its radio goes off, Windows first reports Bluetooth devices as connected, so the device itself is asked too (`Bt.Agrees`).
- Changing networks from droplet gives only the new "connected"; from Windows' list it can give both.
- Events come straight from the notifications. The 120 and 150 ms waits and the slow listing are only for the panel's lists: keep events out of those loops.

It also sends them to island's named pipe (`Island` in `ccd.cs`), with islandctl's checks: same Windows user, identification level only. No island, no message. `docs/ISLAND-LINK.md` is the exact spec; change it together with the code. `ccd.exe --test-event wifi|bt <name> 1|0` sends one by hand. Island 1.1.0 ignores them until its side is made.

droplet shows nothing for them and **must not get a popup of its own**. In island they become small peeks: icon, name, Connected or Disconnected, following island's own rules for fullscreen and Do Not Disturb, with an on/off setting in island's settings.

## Run

```powershell
npm install
npm start      # then Ctrl+Alt+C
npm test
npm run dist   # the installer, in dist\
```
Open panel.html in a browser to preview on mock data.

## Position and how it opens (built 2026-12-24)

All of this is in the settings window (tray menu, or a right-click on the panel).

| Taskbar | "Follow the taskbar" (default) | Main way to open |
|---|---|---|
| Hides itself (the owner's setup) | Top right, the drop falls down | Hot zone on the top edge, hotkey |
| Always visible | At our tray icon, the drop comes out of the taskbar | Tray icon, hotkey, Win+A |

- The helper's `taskbar` message says whether it hides, its edge and thickness (`SHAppBarMessage`); asked at the start, on every open and when the work area changes.
- `place()` in `main.js` puts the window there and tells the page where the panel goes. The drop comes from the taskbar's own edge; `droplet.js` does left and right by swapping x and y.
- Icon in the overflow, or on another screen: the panel goes to the clock's end of the taskbar.
- The hot zone is on when the taskbar hides, off otherwise, until the owner chooses (`hotZone: null` means automatic). It always opens at the top. **Never a bottom-edge hot zone**: it fights the hiding taskbar.
- Win+A is off by default: a low-level keyboard hook that exists only while the setting is on. Windows' own Quick Settings cannot be replaced; don't inject into Explorer.
- Several screens: the panel opens on the one the cursor is on.
- Top left is only an option. It may later belong to a separate notepad idea (top-left corner + drag), so check before defaulting anything there.
