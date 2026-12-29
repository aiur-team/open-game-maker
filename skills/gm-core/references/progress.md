# Report your progress

Every agent working a ticket, a builder's, a fleet worker's or the Executor's, says how far it is (#3934). The app shows
that number with the ticket.

## When
- At the start, after each clear step, and at the latest every 10 minutes while you work.
- When a note or a turn's prompt asks, or your turn has ended without a report for 10 minutes: answer between turns. Never break
  off a step for it, and never start or continue a turn only to report on a ticket that is finished, paused, waiting for
  the creator or out of budget.

## How
- On the host: `gm work progress <owner/name>#<issue> <percent> "<reason>"`; the Executor adds `--agent executor`.
- In an aiur run without that command: emit aiur's `progress` event with the percent, the reason as its `label`.
- The question comes by itself: `gm work progress --turn-end` is this repository's Stop hook. It asks when a turn ends
  after ten quiet minutes, on the ticket the branch names (`aiur/42`, `fix/42-words`), and never on one that is closed,
  on hold or waiting for the creator. Answer with a number; ending the turn without one is recorded as `no_report`.
- In a cloud session, which cannot reach the host: these commands do not work there; the app shows the stage of your pull
  request instead.
- No number to give, or the report fails: `gm work progress <owner/name>#<issue> --failed <step> --error "<what>"`.

The reason is one short line: what is done and what is left. No secrets, keys or names of private games.

## Estimate
Count the steps left until the change is live, not the time you spent. List them (read, build, test, review, checks,
merge, publish) and estimate from what remains, including the rework a review or a red check usually brings.

| Where the work is | At most |
|---|---|
| Written but untested | 50 |
| In review | 80 |
| Live | 100, and only then |

Going down is right when you find more work: report the lower number and say why in the reason.

## Hourly check
The Executor runs `gm work progress --missing`: each line is a ticket with no number, with the agent, the step and the
error. Find the cause of each and fix it or file it.
