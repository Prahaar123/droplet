# droplet: notes for Claude Code

A macOS-style Control Center for Windows (Electron + a C# helper compiled with Windows' own csc.exe). It drops from the top of the screen as a water drop and spreads into the panel. Goal: a pull request into github.com/yatinannam/island (fork: Prahaar123/island, branch `control-center`) as a second window inside island, separate from the notch. Read island's CLAUDE.md before porting; it lists ideas its owner rejected.

The owner works in Windows PowerShell, not WSL.

## Status

- `droplet.js` (motion only) and `glass.js` (paints it): reworked twice from feedback, see the rounds below; the third round is waiting for the owner's review.
- `helper/ccd.cs`, `helper/index.js`, `wifi.js`, `main.js`: run on Windows 11. Checked for real: brightness, dark mode, night light (Windows' Settings page agrees), hotspot. Volume, mute, output device, power mode and app volume run without errors but were only tried with their current values. Not tried at all: switching the radios, joining a network, external monitors (DDC/CI).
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

Where this differs from the section above, this wins. The third round below wins over both.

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
- **Background:** setting `look`, `solid` (default) or `glass`, in the tray menu under Background. Solid is island's: `#000` dark, `#f2f2f4` light, 1 px hairline, flat tiles. No screen capture in solid. Content protection stays on in both.
- **Closing:** when the cursor leaves the panel plus 10 px for 120 ms (island's `LEAVE_PAD` and `closeDelay`), never during a drag. Exceptions, so it does not close under the user: the way from the hot zone to the panel counts as inside; opened with the hotkey or tray, the cursor has to come to the panel first; a shorter page that leaves the cursor outside waits until it is back in. A click elsewhere still closes.
- **Speed is island's:** the panel's size follows spring 240/21 on open and 560/48 on close from the moment it is asked, and the drop joins that curve when it lands (`droplet.js` `_join`). Content fades like island's `.content`. Same stopwatch on both pages: open 95% at 190-198 ms (island 191-204), gone after a close at 322-335 ms (island 354-376).
- **Bars** (`makeBar`): One UI, 60 px, the fill comes from the left with the symbol inside it, no labels, no knob. Tap the symbol: opens the Display or Sound page (on the Sound page it mutes that app). Dragging from the symbol moves the value by the distance, no jump. Master mute is the round button at the top of the Sound page.
- **Dragging brightness** hides everything but that bar (`.seeing`), card at 5% opacity; it all springs back on release.
- **Brightness lag**, pointer to the level Windows reports, in the app: median 34 ms before, 8 ms after; every level shown instead of 16 of 39. `Dimmer` has its own thread, a kept `WmiMonitorBrightnessMethods` object, timeout 0, a value every 16 ms, latest wins. **Don't use the driver ioctl** (`\\.\LCD`): faster, but Windows does not notice it and then ignores real changes.
- **Round buttons:** Power mode, Night light, Hotspot, Dark mode; Keep awake is gone. Night light is also beside the brightness bar, as asked; both buttons show the same state.
- **Night light** has no API: `Night` rewrites Windows' own registry record. If the record looks unfamiliar, the button opens Settings instead. **Hotspot** works unpackaged through `NetworkOperatorTetheringManager`; without a connection to share it opens Settings. **Dark mode** sets both the apps and the taskbar theme and broadcasts `ImmersiveColorSet`.
- Screenshots: `docs/screenshots/`, from the browser preview with sample data. Look at each one before calling it done.

## Run

```powershell
npm install
npm start      # then Ctrl+Alt+C
```
Open panel.html in a browser to preview on mock data.

## Position and how it opens (decided 2026-12-24, not built yet)

Make the position a setting (later: in island's settings), with a smart default from the taskbar mode:

| Taskbar | Default position | Main way to open |
|---|---|---|
| Auto-hide (the owner's setup) | Top right, drop falls down (`origin: 'top'`) | Hot zone on the top edge + hotkey |
| Always visible | Above our tray icon, drop rises out of the taskbar (`origin: 'bottom'`) | Tray icon click + hotkey / Win+A |

- Detect auto-hide with `SHAppBarMessage(ABM_GETSTATE)` (ABS_AUTOHIDE).
- Above-taskbar: anchor the panel to `tray.getBounds()`; read the taskbar edge with `SHAppBarMessage(ABM_GETTASKBARPOS)` so the drop comes from that edge (top/side taskbars exist via ExplorerPatcher).
- Settings: Position (top right, top left, above taskbar, follow the taskbar), Open with (hotkey, tray icon, hot zone, replace Win+A), Hot zone on/off.
- Win+A override: optional, OFF by default, via a low-level keyboard hook. Windows' own Quick Settings cannot be replaced; don't inject into Explorer.
- Hot zone: on by default for auto-hide, off by default when the taskbar is always visible. Never a bottom-edge hot zone (it fights the auto-hide taskbar).
- Multiple monitors: open on the display whose taskbar was clicked, or under the cursor for the hotkey.
- Top-left may later belong to a separate notepad idea (top-left corner + drag), so check before defaulting anything there.
