## Every open task now has the same card: #{{PR}}

"Queued", "Parked" and "Waiting on you" stand at the bottom left where "Working" stands, the title is in the same place and size, and every open task has its bar and percent, also at 0%. This holds for the List and the Board, on a phone and on a computer.

| List before | List after |
| --- | --- |
| <img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/before-list.png" width="300" alt="List on a phone, before"> | <img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/after-list.png" width="300" alt="List on a phone, after"> |

Build order shows only "Complete" and "Total", without the card around them. "Wave 1" starts at the edge of its first task, with more space, and is centred in its pill.

| Build order before | Build order after |
| --- | --- |
| <img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/before-build-order.png" width="300" alt="Build order on a phone, before"> | <img src="https://raw.githubusercontent.com/its-everdred/open-game-maker/d78ddd041cfa6fac87d7569d8f7db767058c7fec/after-build-order.png" width="300" alt="Build order on a phone, after"> |

The percent is the ticked share of the task's own checklist. Where a percent can't be read because of an error, the card says "N/A" and the server notes the task's number and the kind of error.

The pictures show example tasks. The approved boards next to them are in the PR.

All four views were compared with their approved boards. The Timeline looks like its board as soon as its tasks have times. Its phases now keep their bar and percent.

**Still open**
- The look on the real app.
- **Next step for the Timeline:** while aiur is off the server sends no start, no estimate and no order of the tasks, so most rows stay empty. The app does record when a task starts, so real bars are possible. The Timeline also stretches over every task a game has ever finished. I recommend that it shows open tasks and those finished in the last 24 hours, like the approved board, which shows one day.
- Agents that report their own estimate, which is its own piece of work (#3934).
