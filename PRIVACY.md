# Privacy policy

*Last updated: 2026-12-25. Applies to droplet by prahaar for Windows, from GitHub and from the Microsoft Store.*

**droplet collects no personal information.** It has no accounts, no analytics, no advertising and no server of its own. What it reads stays on your PC.

## What droplet reads, and why

| What | Why | Kept? |
|---|---|---|
| Wi-Fi networks in range and saved ones: name, signal, security | To list them and connect | No, only in memory |
| A Wi-Fi password you type | To hand it to Windows, which connects with it | Not by droplet: never in a file or log. Windows saves the network, as it does when you connect in its own settings. If connecting fails, droplet removes it again |
| Bluetooth devices: name, address, whether they are connected | To list, pair and connect them | No, only in memory |
| Volume, output devices, and which apps play sound | For the sound controls | No, only in memory |
| Brightness, power mode, hotspot state, and from GitHub also Night light and Dark mode | For their buttons | No, only in memory |
| The part of the screen behind the panel, or behind Dragnote's drop and note, only with the *Glass* background and only while they are open | To blur it into the glass | No, never saved. *Solid*, the default, captures nothing |
| Where the cursor is, and whether a mouse button is pressed while the panel or the note is open | To open from the top edge or the top left corner, and to close when you click elsewhere | No |
| Which window is in front, only while the panel or the note is open or opening: its number, not its title or content | To give the note the keyboard, and to give it back to the app you were in | No |
| Whether the app in the top left corner of each screen fills it, twice a second | To leave the corner alone in games, videos and presentations | No |
| What you write in Dragnote | To keep your notes | Yes, on this PC, as **plain, unencrypted text**: anyone who can open your files can read it. See [Your notes](#your-notes) |
| The text you copied last, only at the moment you press the *Save to Rough* hotkey | To add it to your Rough note. Anything the app you copied from marks as private, as password managers do, is skipped. droplet can't recognise a password that isn't marked | Yes, in the Rough note, as **plain, unencrypted text**. Skipped text isn't kept anywhere |
| The Windows key and A, only with *Win+A* on | To open droplet with them. Other keys are passed on and not looked at further | No |

Windows counts the list of Wi-Fi networks as location information and may ask you to allow it. droplet doesn't work out where you are.

Your settings are stored on your PC: in `%APPDATA%\droplet`, or for the Microsoft Store version in its own package folder. If the GitHub version was there first, both use `%APPDATA%\droplet`.

## Your notes

Dragnote saves what you write as text files in a `notes` folder beside the settings, while you type. Don't keep passwords in it: the files are not encrypted. *Open notes folder* in the settings shows them.

- *Clear*, in Rough, keeps the old text in a file of its own (`rough.cleared.txt`), so it can be undone, until the next *Clear*. Delete that file too if the text has to be gone.
- If another program changed a note while it was open, that version is kept as a second file.
- Results of sums are only shown, never saved. Clicking one puts it on the clipboard.
- droplet never sends your notes anywhere, never writes them to a log and doesn't use a spelling service. A backup or sync program you set up yourself may copy the folder.
- The note is left out of screenshots, recordings and screen shares, unless you turn off *Hide from screen sharing*.

## What leaves your PC

- **From GitHub:** once a day at most, droplet asks GitHub for the number of its latest version. Nothing about you or your PC is in the request. GitHub sees your IP address, like any website, under [its privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement). droplet only tells you about a new version; it never downloads or installs one. Turn off *Check for updates* in the settings to stop asking.
- **From the Microsoft Store:** nothing. The Store installs and updates it under [Microsoft's privacy statement](https://privacy.microsoft.com/privacystatement).

## island

If [island](https://github.com/yatinannam/island) is running on your PC, under your Windows account, droplet tells it when Wi-Fi or a Bluetooth device connects or disconnects, with the name of the network or device, so that island can show it. This stays on your PC. If island isn't running, nothing is sent or kept.

## Removing your data

**Microsoft Store version:** uninstalling it removes its package folder and what is in it, **your notes included**. Copy them first if you want to keep them.

**GitHub version**, or if you ever had both: uninstalling leaves `%APPDATA%\droplet`, with your notes, in place. Delete that folder to remove them and the settings. Wi-Fi networks and Bluetooth devices you added belong to Windows and stay until you remove them.

## Questions

Open an issue at https://github.com/Prahaar123/droplet/issues. For a security problem, use [private reporting](https://github.com/Prahaar123/droplet/security/advisories/new) instead.

What droplet accesses, in detail, is in [SECURITY.md](SECURITY.md).
