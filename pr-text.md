Refs #2598
Refs #3913

In Activity, every open task now has the same card. The title stands in the same place and size, the bar and the percent are always there, and "Queued", "Parked" or "Waiting on you" stands where "Working" stands. Build order starts with two numbers without a card around them, and each wave's label stands above its first task.

> again i’ve asked over multiple cards, queued and parked at bottom left like working, title in same position. always show progress bars and percent. N/A if an error occurred, but i also want you to identify if that ever happens and find the root.
>
> (Kevin, December 22, 18:52Z)

#3860 changed only the word: "Queued" stayed at the right, because the approved board has it there. His newer words win over the board.

Design: docs/design/ux-canvas/project/Activity.dc.html (List, 390x844)
Design: docs/design/ux-canvas/project/ActivityListDesktop.dc.html (List, 1440x900)
Design: docs/design/ux-canvas/project/ActivityBoard.dc.html (Board, both pages, 390x844)
Design: docs/design/ux-canvas/project/ActivityBoardDesktop.dc.html (Board, 1440x900)
Design: docs/design/ux-canvas/project/ActivityBuildOrder.dc.html (Build order, 390x844)
Design: docs/design/ux-canvas/project/ActivityBuildOrderDesktop.dc.html (Build order, 1440x900)
Design: docs/design/ux-canvas/project/BuildOrder.dc.html (Timeline, 390x844)
Design: docs/design/ux-canvas/project/BuildOrderDesktop.dc.html (Timeline, 1440x900)

## What changed
- **List on a phone:** a task under "Next" has the card of a working one. Title, bar, percent and label stand at the same spot, measured to a tenth of a pixel in every state.
- **List on a computer:** every open row has its bar and percent. "Queued" already stood in the column where "Working" stands.
- **Board:** every open card now has the bar, the percent and its label, so the titles stand at one height in all columns.
- **Build order:** only "Complete" and "Total", without the card. The wave label starts at the edge of its first card, 12 px above it, with 8 px on both sides of "Wave 1" and the count, both centred.
- **Timeline:** a phase keeps its bar and percent while its tasks wait, with 0% for each of them, as on the approved board. Until now one task without a percent hid both, which is every plan while aiur is off. The stripes of a waiting task begin at its edge, as on the board.
- **The game picker above all four views** has the arrow of its boards now. It was drawn smaller, without the round ends.
- **The percent is real.** While aiur is off the server sent none at all, not even for running tasks. It now sends the ticked share of the checklist that the task's agent keeps (the rule from #1326). Nothing reported yet is 0%. All boxes ticked but not done yet is 99%, because 100% is for what is done. Nothing is made up, and no number grows by itself.
- **N/A only after an error.** The server then writes the task's number and the kind of error to its log, once, without any content.
- An empty bar could not be told from the dark background, so every bar has a faint edge: on the cards, above the List and in the phases of the Timeline.
- His words are now in `preferences/progress-on-open-tasks.json`, so the next agent finds them.

KEVIN: I recommend the bar, the percent and the label on every open card of the Board, as you asked for all cards. The approved Board has no bar on waiting cards and no label on working ones. If you prefer that, it is a few lines.

KEVIN: I recommend "Complete" as a percent next to "Total", as it was on your picture. A count such as "2 complete" is one line.

KEVIN: I recommend to leave the waiting cards in Build order as approved: "Queued" stands where a working card has its bar, because the small card has no room for both. With a bar and 0% as well, every card there would have to be taller.

KEVIN: Finished tasks keep the small row in the List and the card with only "Done" on the Board, as approved. Tell us if they should have a full bar too.

## Approved board, before, after, difference
Example tasks only. The four pictures of a screen have the same size and show the same tasks. The difference is what `gm design compare` finds between the approved board and the new version.

**List on a phone**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/list-phone.png" width="900" alt="List on a phone: approved board, before, after, difference">

**Board on a phone, waiting tasks**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/board-phone-waiting.png" width="900" alt="Board on a phone, waiting tasks: approved board, before, after, difference">

**Board on a phone, tasks being worked on**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/board-phone.png" width="900" alt="Board on a phone, tasks being worked on: approved board, before, after, difference">

**Build order on a phone**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/build-order-phone.png" width="900" alt="Build order on a phone: approved board, before, after, difference">

**List on a computer**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/list-desktop.png" width="900" alt="List on a computer: approved board, before, after, difference">

**Board on a computer**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/board-desktop.png" width="900" alt="Board on a computer: approved board, before, after, difference">

**Build order on a computer**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/build-order-desktop.png" width="900" alt="Build order on a computer: approved board, before, after, difference">

**Timeline on a phone, with the times of the approved board**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/timeline-phone.png" width="900" alt="Timeline on a phone: approved board, before, after, difference">

**Timeline on a computer, with the times of the approved board**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/timeline-desktop.png" width="900" alt="Timeline on a computer: approved board, before, after, difference">

**Timeline with what the server really sends while aiur is off**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/timeline-today.png" width="600" alt="Timeline on a phone with the data the server sends today, before and after">

**Every state in the List: working, nothing reported, error, waiting on you, queued, parked**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/every-state-phone.png" width="600" alt="Every state in the List on a phone, before and after">

**Every state on the Board**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/every-state-board.png" width="900" alt="Every state on the Board, before and after">

**A phone held sideways (844x390): List further down at "Next", Board, Build order**

<img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/landscape.png" width="900" alt="List, Board and Build order on a phone held sideways, before and after">

## What differs from the approved boards, and why

| Difference | Kevin's words |
| --- | --- |
| Waiting cards in the List: title at the top in the working card's size, label at the bottom left, bar and percent, 88 px high instead of 76 | "queued and parked at bottom left like working, title in same position. always show progress bars and percent" (December 22) |
| Board: a bar and percent on waiting cards, a label on working ones, so the titles stand 20 to 30 px higher | the same |
| A faint edge around every bar | "always show progress bars": without the edge an empty bar can't be seen on the dark card |
| Build order: two numbers instead of four (six on a computer), at the left, no card. On a phone the rest stands 11 px higher, because "Critical path" was the only label with two lines | "only total and complete", "it looks odd in a card like this" (December 22) |
| Build order: the wave label starts at the first card, 12 px above it. So waves 2 and 3 stand 13 and 25 px lower on a phone (12 and 18 on a computer), and on a phone the line to their first card runs behind the label | "left-aligned above the first ticket and have a little bit more margin", "centered within the pill" (December 22) |

Already on main and not touched here: no grey gloss on cards ("remove all grey background gradients from all cards across the app", December 18), the new pictures of tasks without a still (#3744, "those task placeholder gradients look bad"), no "Waits on" column and a longer bar on a computer ("remove “Waits on” column and ship it", "let progress bar take up a bit more space", December 12), the slightly brighter ring of panels and buttons ("prod glossy glass borders", December 11, approved in #3222), the soft shade behind both rows of the pinned header ("The top nav should always be pinned elements", December 14), an empty Agent column, headings that stand exactly above their columns (1 px beside them on the board), the button "More artifacts", and "Planned" for steps that nobody has queued. The table's heading still says "Ticket", as on the board; #3247 changes it to "Task".

`gm design compare` passes only an identical picture, so it fails for every screen, before and after. Most of what differs was there before:

| Squares of 32 px that differ from the board | Before | After | Of |
| --- | --- | --- | --- |
| List on a phone | 237 | 241 | 351 |
| List on a computer | 818 | 829 | 1305 |
| Board on a phone, waiting tasks | 112 | 121 | 351 |
| Board on a phone, tasks being worked on | 125 | 147 | 351 |
| Board on a computer | 429 | 477 | 1305 |
| Build order on a phone | 167 | 271 | 351 |
| Build order on a computer | 760 | 948 | 1305 |
| Timeline on a phone | 223 | 223 | 351 |
| Timeline on a computer | 678 | 673 | 1305 |

`gm design port --check` fails too: it looks for the board's class names, and this screen has had the app's own names since #2584. I renamed nothing.

## Every place that shows a waiting task
- **Changed:** List on a phone (upright and sideways) and on a computer, Board on a phone and on a computer.
- **Build order:** a waiting card keeps "Queued" without a bar, as on the approved board. A task that is being worked on now has its bar there from the start, with 0% or N/A.
- **Timeline:** a waiting task looks like a working one already, a name without a label. Its phase has the bar now.
- **The game's own menu and build panel** have their own rows, which stay as they are. They show the real percent now, and still say "In progress" when nobody has reported one.
- **The task window** (#3913, #3247): not touched.

## Next step for the Timeline
With the times of its board the Timeline looks like its board, on a phone and on a computer. With today's data most rows stay empty: while aiur is off the server sends no start, no estimate and no order of the tasks. The app does record when a task starts, so real bars are possible. The Timeline also stretches over every task a game has ever finished. I recommend open tasks and those finished in the last 24 hours, like the board, which shows one day. That is its own change, named on #2598.

## If "N/A" ever shows
`journalctl --user -u ogm-api --since -1d | grep -E 'game_(workers|plan)_incomplete'` names the task and the kind of error, such as `TrackerError:403`. Nothing watches that log by itself yet. A read that is only late does not count as an error: the last known percent stays until the new one is in.

What agents would need to send their own estimate is on #2598: https://github.com/its-everdred/open-game-maker/issues/2598#issuecomment-7964966056

## Local tests
- Policy: changed packages, the browser tests of the changed screens, and the new tests on the old code
- Tested head SHA: 69c45bc0eec348b7e0728d38d81e37d5135f093a
- Base: main @ dcaed9b88
- Selection: Activity (List, Board, Timeline, Build order), the game menu's lists, `GET /games/:id/workers`, the planned build order
- `tsc --noEmit` in `apps/web` and `services/api`: passed
- `playwright test activity-waiting-tasks --project desktop` (new): 7 passed. It measures at 390x844, 844x390 and 1440x900
- `playwright test activity-board planned-game placeholder-gradients tasks-unavailable activity-late-history ticket-detail task-scopes`: 26 passed, 6 skipped (each belongs to the other screen size)
- `vitest run` in `services/api` (`test/worker-progress test/build-order test/ticket-workflow test/aiur-off.test.ts`): 166 passed
- `vitest run` in `apps/web`: Activity, Build order and the shared components 293 passed, all of `worker-builds` 209 passed, `game-menu` 177 passed
- `gm prefs check`, and `vitest run` in `packages/gm-cli` (preferences, core skill, skill rules) 42 passed and `packages/game-repo-template` 24 passed
- `vitest run test/skills-sync.test.ts` in `packages/gm-cli`: 16 passed, with 90 s for each test because this machine is busy
- `eslint` and `prettier --check` on the changed files, `source-size.mjs --base origin/main`, `ui-lint.mjs`: passed
- **On the old code all 7 new browser tests fail:** no "0%" on a task nobody has reported on, no "Working" on the Board's cards, no edge on the bar above the List, no bar in a phase of the Timeline, shifted stripes, the other arrow, and "Open", "Waiting" and "Critical path" above Build order
- Read only, against this public repository: the server's own code over 14 open tickets gave the percent of each checklist, and a second look cost no request
- Left to CI: the full suites

## Related work
- Reused: the working task's card (`GlassWorkCard`), `workerProgress` and `createWorkpadReader`, which only aiur's path used so far
- Overlap: #3247, #3624, #3878, #3879, #3904, #3935 and #3954 change some of the same files. On trial only #3247 gets a conflict from this branch.
- Verdict: build

**For #3247, tried with its head c19590ebe.** It replaces none of these files. Main alone has no conflict with it. This branch has two, and one line that only the type check finds:
- `ActivityViews.tsx`, one place: #3247 moves `useActivityDesktop` out, and four small helpers stand right above it. Keep the helpers (`workerPercent`, `openPercent`, `percentText`, `progressTone`), drop the moved block.
- `screens.md`, one block: keep #3247's rows, and in the Activity row the sentences on List, Board and Build order from here.
- `ActivityTimeline.test.tsx`, no conflict for Git: #3247 removes the Timeline's `onPlan`, so the line `onPlan={vi.fn()}` has to go from the new test as well.
- With these three steps the merged result passes the type check, 334 unit tests of Activity and the task lists, 123 server tests and the 7 new browser tests.
- **Agreed: one percent for a task, on its card and in its window.** Today a running task without a report has 0% on its card and "N/A" in #3247's window. #3247's worker changes the window with its next push: the reported percent, else the plan's, else 0. "N/A" stays for a list that couldn't be read and an unknown state. Once this is in main, the same worker adds `source: 'failed'`, so that a percent that couldn't be read is "N/A" in both places. Nothing to do here.
- What must survive: bar and percent on every open card, the label at the bottom left, N/A after an error (`GlassWorkCard.tsx`, `ActivityScreen.tsx`, `ActivityBuildOrder.tsx`, `BuildTracker.tsx`), and the server half (`work-view.ts`, `workpad.ts`, `incomplete-log.ts`, `plan.ts`). `e2e/activity-waiting-tasks.spec.ts` fails if a part of the screen is lost.

## Review
- Own review of the whole change, no second reviewer.
- Privacy: only the percent leaves the server, never the comment it comes from. The log has the task's number and the kind of error.
- Cost: a task's comments are read only after the task has changed, once at a time, and a refused read waits as long as GitHub asks.
- With aiur on, its own path is as before, also for a percent that can't be read: 0%, not N/A.
- Not proven here: the percents of real game tasks, because the live server's GitHub access isn't available here.

## NUC checks needed
On the preview or after the deploy, with aiur off, as the instance owner, at 390x844, 844x390 and 1440x900:
1. Activity, List: under "Next", "Queued" stands at the bottom left where "Working" stands, with an empty bar and 0%. Parked tasks look the same.
2. Activity, Board: every open card has a bar, a percent and a label at one height.
3. Activity, Build order: "Complete" and "Total" without a card, and "Wave 1" above the first task.
4. Activity, Timeline: "Phase 1" has a bar and a percent.
5. **The percents of real game tasks,** the one part not proven here. In a game with its own repository and a running task:
   - Count the boxes in the checklist its agent keeps:
     ```
     gh api "repos/<owner>/<game repository>/issues/<number>/comments?per_page=100" --jq '[.[].body | select(test("(?m)^## Agent Workpad\\s*$"))] | last // "" | [scan("(?m)^\\s*[-*+] \\[[ xX]\\]")] | "\(map(select(test("[xX]\\]$"))) | length) of \(length) boxes ticked"'
     ```
   - The task's card in the List and on the Board shows that share, rounded: 3 of 8 is 38%. With every box ticked it stays at 99% until the task is done.
   - When the agent ticks its next box, the card follows within about two minutes, without a reload.
   - A running task without such a checklist shows 0%, as a queued one does. No card shows N/A.
   - `GET /api/v1/games/<game id>/workers?activity=1` says the same: `"percent":38` and `"source":"workpad"`, or `"percent":null` and `"source":"unknown"` without a checklist.
   - `journalctl --user -u ogm-api --since -1h | grep -E 'game_(workers|plan)_incomplete'` names none of these tasks under `percent`. If it does, their cards show N/A, and the kind of error says why. `TrackerError:403` and `TrackerError:404` mean that the server's GitHub access can't read the comments of that repository. Please post that line on #2598.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_019kxXwK2y4hdC8NFqWSkgty
