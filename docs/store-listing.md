# Microsoft Store submission

What goes into each page of the submission in Partner Center. The package is `dist\store\droplet-store-<version>.appx` from `npm run dist:store`.

**Before building the final package:** reserve the name, then copy *Package/Identity/Name*, *Publisher* and *PublisherDisplayName* from Partner Center's *Product identity* page into `build/store.js`. They are placeholders now, and the Store refuses a package with others.

## Pricing and availability

- **Markets:** all
- **Visibility:** *Private audience* for the first submission. A product that was public can't go back to private, so this has to come first.
- **Price:** Free

## Properties

- **Category:** Utilities & tools
- **Privacy policy:** https://github.com/Prahaar123/droplet/blob/main/PRIVACY.md
- **Website:** https://github.com/Prahaar123/droplet
- **Support:** https://github.com/Prahaar123/droplet/issues

## Age ratings

Answer the questionnaire as a utility. droplet has no violence, no purchases, no ads and no chat between users. It does not work out or share where the user is.

## Store listing (English)

**Description**

> droplet is a Control Center for Windows. It falls from the top of your screen as a water drop and spreads into a small panel with the controls you use most. Move the cursor away and it is gone.
>
> Wi-Fi: switch it on or off, see the networks in range, and join, leave or forget them.
>
> Bluetooth: switch it on or off, find and pair devices, and connect or disconnect headphones and speakers.
>
> Brightness and sound: one large bar for each. Behind them are every screen, every app's own volume and the output device.
>
> Four round buttons of your choice: Power mode, Keep awake, Hotspot, Screen snip, Lock PC and Calculator.
>
> Dragnote: a notepad in the top left corner. Pull the drop out and let go, and it spreads into a note that saves as you type. Rough does quick math, with percent, currencies and totals. Important has checkboxes. A hotkey adds the text you copied last without opening the note. Your notes are plain text files on your PC, and droplet never sends them anywhere.
>
> Make it yours: a solid or a glass background, dark or light, and six accent colors. Open it with a hotkey, the tray icon or, if your taskbar hides itself, by resting the cursor on the top edge of the screen.
>
> droplet has no account, no ads and no tracking, and it is open source. It works on its own, and connects with the separate app island when both are installed.

**Product features**

- Wi-Fi: networks in range, join, leave and forget
- Bluetooth: pair devices, connect and disconnect headphones and speakers
- Brightness for the built-in screen, and for monitors that support DDC/CI
- Volume for the PC and for each app, and the output device
- Power mode, hotspot, keep awake, screen snip, lock and calculator buttons
- Dragnote: a notepad with quick math and checkboxes, saved as you type
- Solid or glass background, dark or light, six accent colors
- Opens with a hotkey, from the tray or from the top edge of the screen
- No account, no ads, no tracking

**What's new in this version:** leave empty for the first submission.

**Screenshots:** 1536x864, in `docs/store`, in this order. `npm run store:screenshots` draws them again. They show the Store edition with sample data.

| File | Caption |
|---|---|
| `main-dark.png` | Everything in one small panel |
| `wifi.png` | Join a Wi-Fi network without opening Settings |
| `bluetooth.png` | Your Bluetooth devices |
| `sound.png` | A volume for every app, and the output device |
| `dragnote.png` | Dragnote: quick math and checkboxes, a drag away |
| `main-light.png` | Light mode |

Don't use the pictures in `docs/screenshots`: they show Night light and Dark mode, which the Store edition does not have.

## Submission options

### Why each capability is needed

`runFullTrust` is a restricted capability, so Partner Center asks for a reason:

> droplet is a desktop (Electron) app with a small helper program. It needs full trust to show an always-on-top panel at the edge of the screen, and to use the Windows desktop APIs for volume and output devices (Core Audio), brightness (WMI and DDC/CI), Wi-Fi networks (Native Wifi) and the power mode. Its notepad also uses them to take and return the keyboard focus, and to read copied text when the user presses that hotkey. It runs as the user, never as administrator.

The others need no approval. If a reviewer asks:

| Capability | Why |
|---|---|
| `radios` | The Wi-Fi and Bluetooth switches |
| `wiFiControl` | The list of Wi-Fi networks, joining one, and the hotspot button |
| `bluetooth` | The list of Bluetooth devices, pairing and connecting them |
| `graphicsCaptureWithoutBorder` | Only for the optional glass background: droplet blurs the part of the screen behind its open panel. Without this, Windows draws a colored border around the screen. The picture stays in memory. The default, solid background captures nothing |

The package also declares:

- the link `prahaar-droplet:`, which opens the panel or the settings and does nothing else;
- a startup task, off until the user turns on *Start with Windows*.

### Notes for certification

> droplet has no main window, and nothing appears when you start it. To open the panel, do one of these:
>
> 1. Press Ctrl+Alt+C.
> 2. Click droplet's icon in the tray. It may be in the ^ menu.
> 3. Press Win+R and enter prahaar-droplet://open
>
> If the taskbar is set to hide automatically, you can also rest the cursor on the top edge of the primary screen, about 300 pixels from its right end.
>
> Dragnote, the notepad: press Ctrl+Alt+N. Or move the mouse into the top left corner of the screen, press on the bulge that appears, drag it at least 60 pixels away and let go. Esc or a click elsewhere closes it. Ctrl+Alt+R adds the text that was copied last to its Rough tab; a tiny drop in the corner confirms it. The clipboard is read only when that hotkey is pressed, and content marked as private is skipped. Notes are saved as text files in the app's data folder and are never sent anywhere.
>
> The panel closes when the cursor leaves it, when you click elsewhere, or with Esc. For the settings, right-click the panel, or right-click the tray icon and choose Settings. Quit is in the tray icon's menu too.
>
> The panel and the note are excluded from screen capture on purpose, because their glass background would otherwise capture itself. For the note this can be turned off in the settings. They do not appear in screenshots, recordings or some remote sessions. Please look at the screen itself to test it.
>
> No account is needed. The controls depend on the hardware: without a Wi-Fi or Bluetooth adapter, or a screen whose brightness can be changed, that control has nothing to show. The hotspot button opens Windows Settings when there is no connection to share.
>
> Windows counts the list of Wi-Fi networks as location information and may ask for permission. If it is refused, the Wi-Fi page has a button that opens the Windows setting. droplet does not work out or store a location.
>
> Windows settings change only when the user presses the control for them. "Start with Windows" is off by default. "Win+A, instead of Quick Settings" is an option that is off by default; only while it is on, a keyboard hook looks for that one key combination.
>
> island is a separate app by another developer. droplet does not need it. If it is not installed, the Island tab in the settings only shows a button to its page in the Microsoft Store.
