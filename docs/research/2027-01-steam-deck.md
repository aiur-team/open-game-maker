# Steam Deck: what we could test ourselves

Ticket #5214. Tested on January 2, 2027, on main at 606d24dd.

## Result

At the Deck's screen size (1280x800) a controller's D-pad reaches every control we walked, and a game can be started,
paused and left with the controller alone. Nothing had to be fixed. Pressing every control was not tested, nor were the
installer and Big Picture.

## Screen and focus

Chromium at 1280x800 with an emulated standard controller, and sample data.

- **44 windows and panels** (menus, settings, versions, controls, editor panels, the on-screen keyboard): the D-pad
  reaches every control and gets stuck nowhere. These are the sheets of `walk-sheets-app`, `-editor` and `-play`, run
  once at this size. The test opened each one with a click; from there on it was the D-pad. It was not tested what each control does when pressed, or closing each
  one with B. Three editor panels (Monsters, Music, Allowed assets) showed that their assets could not load, and Budget was
  partly loading, so controls that come with that data were not walked. Pictures: [1](2027-01-steam-deck/windows-1.jpg), [2](2027-01-steam-deck/windows-2.jpg),
  [3](2027-01-steam-deck/windows-3.jpg).
- **6 pages** (title, sign-in, games, catalogue, New Game, Activity): none is wider than the screen, and every control can
  be reached. Sign-in, catalogue, New Game and Activity open with nothing selected; the first D-pad press selects
  something. Catalogue and Activity had no data here.
- **One trip, controller only:** open a game from the list, Play, Start for the menu, B back to the game, Start again, Leave game, back in
  the list ([pictures](2027-01-steam-deck/trip.jpg)).

## Text size

Almost all text is 12 px or larger. 11 px is used for small headings in Settings and Requests, pack names under assets, and
a few tags. On a 7 inch screen of 1280x800 an 11 px font is about 1.3 mm high. Whether that reads well is for a person with
the device to say. Display settings have a text size slider.

## Not tested

- **Installer** on a Linux desktop with Steam and Chrome as a Flatpak: install, start, install again, uninstall.
- **Big Picture** with a real controller: the shortcut and our layout.
- **Only the device shows:** Gaming Mode, trackpads and back grips, Steam's own keyboard, two controllers seen for one
  device, speed and battery, sleep and wake, sound, the touchscreen.
- A real game: the trip used the test game.
