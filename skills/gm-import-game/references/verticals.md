# The verticals

One specialist for each. Every section says what to load and read, what to answer, what to measure, and what to hand back.
"Sizes" are 390x844 and 844x390 (phone), 820x1180 and 1180x820 (tablet) and 1920x1080 (computer), always in the app shell:

```sh
gm look shell --dist <built game dir> --out shots/<vertical> --tap '<text of the start button>'
```

That command takes every size at once. `--tap` finds page text only. For buttons drawn on a canvas use
`--input 'tap:<x>:<y>,wait:1000'` in game coordinates. Look at every picture yourself. A number that this page gives without a
source is our house rule: miss it only with a reason in the hand-back.

## Which ones does this game need?

| Vertical | Needed when | Skip when |
|---|---|---|
| `screen` | always | never |
| `controls` | always | never |
| `menus` | always | never |
| `art` | the game draws pictures or text at a size other than its own | everything is page text and vector art |
| `online` | the original has more than one player, on one device or many, or a second player would be easy to add | one player's story or world, with no place for a second |
| `saves` | anything is worth keeping: progress, options, scores | a round lasts minutes and leaves nothing behind |
| `performance` | always | never |
| `sound` | the game makes a sound | it is silent |
| `editor` | the game has values a player would enjoy changing, and the author allows it | the author said no |
| `credits` | always | never |
| `updates` | the author still works on the game | the author has ended it, or cannot be reached |

## Screen and layout (`screen`)

- **Load** `gm-ui-hud`. **Read** the plan's answers 5 and 6, and the code that sets window size, scale and camera.
- **Answer:** What decides the size of the picture? Can the game show more of its world in a tall screen, or must it be laid
  out anew? What is placed by fixed numbers? Is everything the player reads or touches inside the safe area?
- **Do first:** let the game see a window of the frame's real shape and size, and follow it when it changes. A port that
  keeps a fixed desktop window (1366x768, say) and scales it down gets black bars, tiny text and a tiny player from that one
  line. Then set the camera's zoom for the size of the player's figure, and let the view show more or less of the world. Upright, use the full height: the world on the whole screen, or the world above and maps, scores
  and bags below it. Several players on one device need one camera for all of them; a player on his own device gets a
  camera that follows him.
- **Check, at every size and on every screen in the plan:**
  - The game covers at least 90% of the frame. Bars are allowed only where the game's rules need a fixed view (say which).
  - The player's figure is at least 48 CSS px tall on a phone, 64 on a tablet. Pixel art stays at whole steps of the
    device's pixels.
  - Text is at least 16 CSS px on a phone. On a canvas: drawn font size × (canvas width in CSS px ÷ canvas width in game
    units) × the game's own zoom.
  - Nothing important lies under a notch, under OGM's corner buttons or under the on-screen controls (zones: `gm-ui-hud`).
  - Turn the phone during play: the picture fits again within a second and nothing is lost.
- **Hand back** one sheet of all screens at all sizes, before and after, and the measured sizes.

## Controls (`controls`)

- **Load** `gm-input` with [choose the layout](../../gm-input/references/choose-layout.md) (one home layout, the standard
  diamond before any other arrangement). **Read** the plan's
  answer 4 and the [adapter guide](../../gm-input/references/external-game-adapter.md).
- **Answer:** Which actions does the player need on each screen? Which of the original's keys are only shortcuts? What does
  a tap on the picture do? What did the original do with the mouse?
- **Check:**
  - `gm check controls` passes, and so does the four-input check of stage B.
  - The same action has the same button on every screen and at every size. Go through all screens of the plan and write
    down the button for each action: one row per action, no two answers in a row.
  - Every action can be reached by touch, by keyboard and by controller. One press causes one action.
  - Hold each direction and walk for 10 s; press a button while walking. Finish long dialogs first: a game that waits for
    "next" looks like one that cannot walk.
  - Hold a direction while a menu opens, while the game pauses and while the app goes to the background: nothing keeps
    moving afterwards.
  - Text entry opens the phone's keyboard: [a real Android phone](../../gm-qa/references/android.md).
- **Hand back** the table of actions, with key, controller button and on-screen button.

## Menus and game UI (`menus`)

- **Load** `gm-ui-hud`, and the preference `imported-game-menus`: keep the game's own menus as they are, and OGM's general
  settings stay in OGM's menu. Change a menu only where a check below fails, and only as far as that check asks. **Read** every screen of the plan.
- **Answer:** Can each screen be used and left with a finger, a mouse, keys and a controller? What do labels and hints say
  that is wrong here (key names, "Quit to desktop", window size, "press any key")? Which screen has no way back?
- **Check:**
  - Every button that the game draws answers a tap and a click at the place where it is drawn. Write a browser test that
    presses each of them at each size. Read the places from the game, never copy them.
  - On a phone the main button of a screen is at least 64 CSS px high, every other one 44, with 8 px between them. Lists scroll by finger. No line is cut off at 390 px width.
  - No key name in any text while the player uses touch or a controller. Search the source for them.
  - Pause is OGM's. The game's own pause menu does not open as well, and what only it offered can still be reached.
  - Start to play takes no more presses than in the original.
- **Hand back** the test, and before and after pictures of each menu on a phone.

## Art and text sharpness (`art`)

- **Load** `gm-pixel-art` for pixel art, otherwise `gm-ui-hud`. **Read** how pictures are filtered and which fonts are used.
- **Answer:** Is the picture drawn at the device's real pixels? Which font does a browser not have?
- **Check:**
  - The canvas has CSS size × device pixel ratio in pixels, up to a ratio of 2. Compare a 200 px piece of the screen at 3×
    with the original: text has clean edges, pixel art has no half pixels, nothing is stretched.
  - Every sign the game writes exists in a font that ships with it. List all characters outside ASCII in the source (hearts,
    arrows, letters with accents) and look at each on the screen. A computer lends its own fonts, a browser frame does not.
  - Pictures made smaller for the web: compare at the closest distance the player can get, side by side.
- **Card:** make the logo and thumbnail with [gm-game-card](../../gm-game-card/SKILL.md): existing logo, map or clean
  gameplay pictures from the pinned source first; private game art stays out of public repositories.
- **Hand back** the pieces side by side, and the list of signs.

## Online play (`online`)

- **Load** `gm-multiplayer-ready`, then [two accounts](../../gm-qa/references/two-accounts.md). **Read** the plan's answer 9 and
  [platform rules](../../gm-multiplayer-ready/references/platform-rules.md).
- **First:** does core connect this engine family to rooms? Its reference page (the table in [port-plan.md](port-plan.md))
  says so under "Playing online". Without that the external adapter refuses a manifest with `net` ("requires a
  game-specific network integration"): search core's issues and pull requests for the family, and file it on the first day
  of the port when there is none. The connection belongs in core. No game opens a socket or runs a server of its own.
- **Answer:** Where can one module take the place of the game's network or of its extra local players? Who decides what
  happens: one player's device, or each its own? What does a guest have to know, and how large is it for each picture? Which
  of the original's network faults would become ours? What happens to computer players, pause and the end of a round?
- **Do:** on one device per person, each player has his own camera and the same controls as alone. Local play on one
  device stays where the original had it. Friends come in through OGM's invite and room; the game's own page for addresses
  and ports goes.
- **Check:**
  - Two accounts on two browsers play a whole round and agree on the score, twice in one room. A room with the largest
    number of players starts.
  - Under a bad line (`gm qa room --local --link bad` where the game supports it) the game stays playable and both agree at the end.
  - A guest leaves and comes back; the leader leaves. Each time the others see within 5 s what happened, and nobody is stuck.
  - Received data is checked before use: a message that is too long, of the wrong type or from the wrong player changes nothing.
  - Play alone works as before, without a room.
- **Hand back** the recording of a round from both sides, and the sizes and rates of what is sent.

## Saves and coming back (`saves`)

- **Load** `gm-input` (adapter guide, "Scoped saves"). **Read** the plan's answer 7 and every place that writes a file.
- **Answer:** What would a player be angry to lose? When does the game refuse to save, and who tells the player? Which file
  did the plan miss?
- **Check, in the app with a signed-in account:** the game's own page keeps files where the app does not.
  - Play, reload, continue: place, belongings, time and options are back. Do it from three different places of the game, one of
    them after ten minutes of play.
  - Close the page without saving first: at most the last 60 s are lost, or the plan names the author's reason.
  - `gm qa two-devices <game dir>` passes: a second device takes over and nothing is lost.
  - Pause is OGM's: time, enemies, timers and sound stand still, and going on does not jump. Coming back later starts at
    the main menu with "Continue", or paused where the player stood when he was deep in play. It never runs on by itself.
  - All save files together stay under 4 MiB (the adapter's limit), also after a long game. A save of the version before still opens.
  - While the game refuses to save for more than a minute the player can see it.
- **Hand back** the table: place, what came back, size of the save.

## Performance, memory and long walks (`performance`)

- **Load** `gm-performance`, then [the first download](../../gm-qa/references/first-download.md). **Read** the plan's answers 10 and 11.
- **Answer:** What does the game do in every picture that it could do once? What does it load when the player goes somewhere
  new? What does the original do on another thread, and who does it here? What stays in memory after he has left?
- **Check:**
  - **The long walk:** one session of at least 20 minutes with real input, at least 10 of them away from the start, through
    every kind of place, a night, a level change or a round end. Record the time between pictures
    (`requestAnimationFrame`) and report the longest gap and every gap over 250 ms with its place, not only the average. In
    play there is none over 250 ms. Loading a new place takes at most
    5 s and shows that it loads. A test that stands on the first screen proves nothing.
  - **Speed:** p95 of the walk's recording under 33.3 ms at phone size, also counted by itself for the heaviest place. `gm perf
    --frames` sends no input, so for a port it measures the title only. Numbers of a slow test machine are compared only with the same machine.
  - **Memory:** note the browser's memory at the title, in play, after 10 and after 20 minutes. The whole page stays under
    500 MB for a phone and 1 GB for a tablet, and the last two numbers differ by less than 10%. Count pictures as width ×
    height × 4 bytes: the size of a file says little.
  - **Start:** the title within 10 s and play within 20 s on the test machine; `gm qa slow-phone <built game dir>` passes.
- **Order of repairs:** remove work done again and again; load ahead and in small pieces; make pictures smaller; split the
  download. A smaller window is the last resort.
- **Cannot be met?** Say on which devices the game may not start, with the measured number, and have the title say so
  before the download. This is a question for the creator, with your proposal.
- **Hand back** the table before and after, and the route of the walk, so that the next version can be walked again.

## Sound (`sound`)

- **Load** `gm-audio`. **Read** the plan's answer 8.
- **Answer:** Which sounds does the game never get to play here? Which of OGM's sliders moves what?
- **Check:**
  - Sound starts with the first press, whether it is a tap on the picture, an OGM button, a key or a controller.
  - OGM's sliders for music and for effects each move the right sounds, and mute silences all.
  - Silence in pause and in the background; `gm qa sound-resume <game dir>` passes, or its exit 75 is explained.
  - Ten minutes in: no crackle, no sound that repeats without end, no music lost after a screen change.
- **Hand back** a clip with sound from the title into play. Sound on a real iPhone stays "not tested" until somebody heard it.

## The editor (`editor`)

- **Load** `gm-tunables`. **Read** the [editor contract](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/editor-contract.md)
  and, for LÖVE, "LÖVE games" in `packages/sdk/README.md`. Ask first what the author allows (`author`).
- **Answer:** Which five to ten values would a player change first (speed, lives, number of enemies, length of a round)? What
  must stay as the author made it?
- **Check:** a change shows in play at once or after a restart that the editor announces. Undo brings the old value back.
  The lowest and the highest value of each control still give a game that can be played. Without changes the game plays exactly
  as before. Saves work with and without the editor.
- **Hand back** the list of values with their ranges, and what was left out.

## Content rating and credits (`credits`)

- **Load** `gm-assets` (licences and the asset list). **Read** the plan's answer 2 and the
  [credits page](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/credits.md).
- **Answer:** Who made what, and what do they ask for? What would a parent want to know: violence, blood, fear, language,
  gambling, alcohol, chat with strangers? OGM has no rating field yet, so write these facts into the plan, without a
  judgment. The author's content is not toned down.
- **Check:** OGM's Credits show the author first and every source that asks to be named. The game's own credits still open.
  Every file in the build has an entry with its rights (`gm check assets`). The build is visible only to the people the author agreed to.
- **Hand back** the credits as a picture, and the facts for the rating.

## Updates from the author (`updates`)

- **Load** `gm-release-version`. **Read** the port's patches and pins. The app's own notice for new versions is
  [#3647](https://github.com/aiur-team/open-game-maker/issues/3647).
- **Answer:** How does the author hand over a new version: commits, or archives? Which patch would break first?
- **Check:** one command takes a newer version on a branch of its own, pins it, and names each patch that no longer fits, with
  file and place. It pushes nothing to the author. Try it with his next version, or with an invented change of one patched
  line. For archives it checks name, SHA-256 and order. A note tells what to look through in every version: new save files,
  new screens, new keys, new large files.
- **Hand back** the command, its output on the trial, and the list of faults for the author with proof for each.
