Refs #3791
Refs #3793

Four things change:

1. **The message box grows upwards.** With several lines, + stays in the lower left corner and the arrow in the lower right one, and the text grows up between them. Kevin on #3791: "also when input is multi line, leave the + and up at bottom corners and expand the text area up".
2. **It is drawn as on its approved board.** Its fill, rims, icons, chips and distance from the sides were a little off. It's the shared box, so every chat has both changes.
3. **The studio's owner and its admins have no message limit any more.** Kevin on the same ticket: "message limit?  remove this limitation". Every other maker keeps theirs. See "The message limit" below.
4. **After a live call its lines keep their distance from the sides.** That is point 2 of #3793.

KEVIN: Do the words of a long message stay between the two buttons? Recommended: yes, as built, so nothing jumps when the second line starts. The other choice is above the buttons at the box's full width, as on the approved board while you dictate. On a phone each line then holds about 70% more.

KEVIN: Other makers keep their limits in their own games: 200 messages a day, 60 an hour and 20 pictures an hour. Recommended: leave that, because every answer costs money. The other choice is no limit for them either.

KEVIN: You can still start at most 10 tasks an hour from the chat. Recommended: keep it, because each task starts a worker on the host and costs far more than an answer. The other choice is a higher number for you.

## The approved board, before, now and the difference

Design: docs/design/ux-canvas/project/ChatComposer.dc.html (empty, typed, with files, dictating, muted, live call; 390x844)
Design: docs/design/ux-canvas/project/AgentChat.dc.html (where the box stands in the in-play chat; 390x844)
Design: docs/design/ux-canvas/project/V2CellarArena.dc.html, V2CellarArenaLandscape.dc.html, V2CellarArenaDesktop.dc.html (the box in the editor's bar; 390x844, 844x390, 1440x900)

Copied from `ChatComposer.dc.html` lines 15 to 36, `chat.css` lines 11 to 68 and `glass.css` lines 45 to 65 and 234 to 242. `gm design port --check` can't find the board's class names, because the box is the shared part `aiur-composer`, which has its own.

Every row shows the same place on the page at the same size, with everything but the box hidden. The last picture is the one of `gm design compare`.

![The message box in six states: approved board, before, now and the difference](@@RAW@@/box-states.png)

![The message box in the editor's bar at three sizes: approved board, before, now and the difference](@@RAW@@/box-editor.png)

What still differs from the board:

- **The rim** of the box and its buttons is the app's (#3146), brighter at the top and at the bottom than the board's. In the editor's bar it is the board's own, and there the comparison finds no difference at all. Kevin on 2026-12-22, on the task window: "i also like the design input boxes more, the way theyre flat, update across all in the app" ([#3247](https://github.com/its-everdred/open-game-maker/pull/3247#issuecomment-7970195817)). This change takes the grey shine off the box. The flat fill, rim and shadow for every input box of the app follow as their own pull request on top of this one.
- **Words during a live call:** all the words that are still being heard are in the quiet colour. The board shows the first ones in the normal ink, but the voice service doesn't say which words are settled.
- **A file's chip** has no small picture before its name. The board's chips are game assets from the asset browser (`ABChat`), and those have their picture in the app too. No board shows a file from your device, so its chip follows the assets' one, and the box's own part has no place for a picture. In the board's picture a plain tile stands for it.
- **A file without words:** the app shows the arrow, because a file can be sent alone. The board shows it only with words.

The wave moves with the microphone. For the comparison it stands still in the board's sample shape.

## Several lines, before and now

**Phone, 390x844**

![The message box with several lines on a phone, before and now, and now with one line and with thirty lines](@@RAW@@/phone.png)

**Phone on its side, 844x390**

![The same on a phone on its side](@@RAW@@/sideways.png)

**Computer, 1440x900**

![The same on a computer](@@RAW@@/computer.png)

The boards have several lines only while you dictate. The buttons in the corners, the fixed lower edge and the growth upwards are the same there: [phone](@@RAW@@/board-phone.png), [sideways](@@RAW@@/board-sideways.png), [computer](@@RAW@@/board-computer.png).

**Every other chat, now:** [phone](@@RAW@@/chats-phone.png), [sideways](@@RAW@@/chats-sideways.png), [computer](@@RAW@@/chats-computer.png), [light themes, the largest text and attachments](@@RAW@@/light.png).

## What else changes on the screen

- **The in-play chat:** the box stands 10 px from the sides and the bubbles 14 px, as on `AgentChat`. Before, it was 12 and 20 px.
- **The editor's open chat:** the bubbles stand 14 px from the sides, as on `ChatA`, the lines of a finished call too. Before, typed lines had 8 px, and the lines of a call touched the edge of the screen (#3793).
- **A phone on its side:** the text shows four lines and then scrolls. Before, it showed about seven, and the box covered most of the chat. Where the keyboard makes the page lower, it shows fewer, so that both buttons stay on the page: [before and now](@@RAW@@/low.png).
- **The logo step of New Game on a small page:** a long message stops growing sooner, so Skip and the arrow stay on the page. Before, the box pushed them off it: [before and now](@@RAW@@/logo.png).
- **Light themes:** the box was grey there and has the light fill of the other glass cards now.
- **Text size 200%, one line:** the buttons are 2 px lower than before.
- **One line of text looks as before** in the editor's closed bar and in the logo step. Both had the board's look already, each with its own copy of the styles. The copies are gone.

What doesn't change: recording, sending, attachments and the box's own code (`vendor/aiur-conversation`).

#3942, the box at the bottom of every chat, is on main. All pictures here have it, before and now.

## Together with #3247 (reviews, tasks and requests)

A trial merge with its head c19590ebe has no conflict, and all of this change arrives there as it is. Its own styles for the box in a task's window and in the review bar come later and win. Nothing of this branch has to be put back by hand.

## The message limit

- **The studio's owner and admins:** no limit an hour, none a day and none for pictures, in every game. An admin is whoever may open `/admin`.
- **Everybody else:** as before, in their own games too: 60 messages an hour, 200 answers a day and 20 pictures an hour. The tests that main has for these limits are unchanged and pass.
- **A page that sends by itself:** whoever has no limit waits after 20 messages in one minute until that minute is over, in a task's chat too. The chat says so with the line it has today, "Message limit reached. You can write again at …". Pictures don't count, so three messages with eight pictures each are three. A message that is sent again counts.
- **A request that is refused anyway** doesn't count towards any of these limits.
- **Noticing such a page:** the guard slows it down, it doesn't end it. When somebody without a limit passes 500 answers in 24 hours, the server writes one line to its log, `conversation_sender_busy`, once a day. It has the user id and the number, never a word of a message. The count starts anew when the server restarts.

Today only a game's owner gets answers in its chats. So the owner of the studio and admins write without a limit in their own games now, and in other people's games when other editors may write to the agent. That is the last part of #3791 and gets its own pull request.

What stays, for everybody: 10 started tasks an hour (see the question above), eight pictures in one message and the size of each, and the spending rules of the account and of the host.

Known: each task's own chat has an older guard that stays for everybody, 30 messages and 20 files a minute from everybody together. So three messages with eight pictures each within one minute stop there, for the studio's owner too. In the editor's chat they go through. It can change after December 24.

No database change and no new setting.

## Local tests

Policy: partial
Tested head: @@HEAD@@
Base: origin/main @ @@BASE@@
Selection: the message box in every chat that has it, the chats whose distances from the sides changed, and the API's chats, whose limits changed.

@@TESTS@@

What the limit's tests check: 201 messages and 21 pictures of the studio's owner go through within half an hour, and an admin's too. Another maker's 61st message, 21st picture and 201st answer in a day are refused in their own game, with the time they can write again. The owner's 21st message in a minute waits and goes through when the minute is over; so does the same message sent 21 times, and the 21st message in a task's chat. Pictures don't count for that. The chat's eleventh started task in an hour is refused, for the studio's owner as well. The log line comes once and holds none of the words.

Not tested:

- A real phone's keyboard. The pictures use a page as high as the space that a keyboard leaves (390x508).
- Which kind of account Kevin has on the studio. I can't see the host, so that is one of the NUC's checks below.

## Related work

- Reused: the box's own `align-items: end`, which our style had overridden, and its height tokens. The one rim of all glass controls (`--ogm-component-rim`) and the strong fill of the glass cards. For the limit `createRateLimiter`, the chat's own table for the count of a day, and today's text at a limit. Two screens' own copies of the board's box are gone.
- Overlap: #3954 (`components.md`), #3952, #3932, #3928 and #3905 (`.env.example`, `runbook.md`), #3933 (`build-chat/routes.ts` of the API), #3904 (`edit-workspace.css`, `components.md`), #3878 (the generated preference lists) and #3247 (see above). A trial merge with each has no conflict. The drafts #3624 and #3472 share `components.md`, `.env.example` and `runbook.md`; they conflict with main already, and this change adds no conflict.
- Verdict: build

## Review

Two code reviews of the whole branch, and a third one by another agent. Everything they found is repaired:

- A failed message that is sent again and again counts in the minute too (c881f1b79).
- So does a request whose task could not be filed. A task's own chat has the same guard, and the log line counts every time the agent is asked (ee02c312e).
- A request that is refused anyway doesn't count, a test says that the chat's eleventh started task in an hour is refused, and the runbook says who has which limit (cecd15a0f).
- The asset chip in the UI list is light under a light theme too (009b45518).

Looked at by eye: every chat that has the box, before and now, at 390x844, 844x390 and 1440x900, on the low pages 390x508 and 844x200, in the light themes and with the largest text.

## NUC checks needed

- Kevin's account counts as admin (`/admin/users` says Admin), or its id is the one in `OGM_INSTANCE_OWNER_ID`. Either is enough for "no limit".

At 390x844, 844x390 and 1440x900, in the editor's chat:

- Type three lines. + is in the lower left corner, the arrow in the lower right one, and the box's lower edge doesn't move.
- On a real phone with the keyboard open: the last line and both buttons can be seen and reached.
- On a phone: start a live call, say two sentences, hang up. The bubbles stand 14 px from both sides, as the typed ones do.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_019kxXwK2y4hdC8NFqWSkgty
