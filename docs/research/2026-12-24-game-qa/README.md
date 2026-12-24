# Which kinds of game QA would have caught our faults

Research from December 24, 2026. Three QA skills are designed and ticketed. None is built or proven yet.

## What went wrong

Tickets opened since December 2 in the app and games repos, sorted by title and, for the main examples, by reading them. The counts are a judgement, not a measurement. How long each fault lived unnoticed was not measured.

| Group | Tickets | Examples | Who noticed | What would have caught it |
|---|---|---|---|---|
| Checks that fail for their own reasons | 83 | flaky tests (#4063, #3720), a bot that looked for a puzzle board in an action game (#3514), taps timing out on a busy machine (#2131) | checks and agents | running the same check on a build known to be good |
| Online, rooms and saves | 23 | "Save failed" with two devices (#4022), a lost seat (#3857) | players, testers | a whole match between two accounts, and one account on two devices |
| An input that does nothing | 17 | the keyboard dead until a click (#3978), Copy in the room link (#4037) | players, testers | playing with one way of input at a time |
| Wrong looks | 10 | cropped trailers (#4012), fighters of different sizes | the owner | comparing with the approved design |
| Slow first visit | 8 | no game opens on a slow phone (#3767), 5.2 MB before the title screen (#3848) | measurements | counting the download before the title |
| Sound | 3 | sound gone until a reload (#4033) | the owner | interrupting the sound during play |

## Ranking

By faults caught for each minute of run time and each token. The costs are estimates.

1. **Control run:** nothing extra for a green check, one more run for a red one. Touches the largest group.
2. **One way of input at a time:** a few minutes a game, no reading by an agent unless it fails.
3. **Download before the title:** about a minute a game. Bytes don't change when the machine is busy.
4. **Sound after an interruption, and two devices:** cheap to run, but a proof also needs an older version of the app.
5. **Whole online matches:** many faults, but long runs. Already being built.
6. **Comparing looks:** already being built (#3945).

## What we have

| Kind | State | Today |
|---|---|---|
| Opens and draws | enough | `gm qa open`, `gm qa health-check`, `gm qa play-check` |
| Every mode with a bot | weak | `gm qa playtest` uses the keys or the on-screen controls, never both, and never Confirm or Back |
| Each way of input alone | missing | |
| Online | weak | `gm qa room`, `gm qa multiplayer`; a match check after each change is in work |
| Slow phone | weak | `ogm-qa-phone-performance`: Blobs and the app only, by the clock; its run of December 24 was red and incomplete |
| Frame rate and memory | not reviewed | `gm perf` |
| Sound | weak | `gm check audio` and unit tests; nothing interrupts a whole game |
| Looks | weak | `gm qa look`, `gm-verify`; the design check is in work |
| Trust in the checks | weak | exit 75 for machine problems in some commands; no control run |

## What others use

Stars and dates as of December 24.

| Source | Licence | Last push | Stars | Use for us |
|---|---|---|---|---|
| [web-game-playtest](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/HEAD/skills/web-engines/web-game-playtest) (skill with a Playwright runner) | Apache-2.0 | Dec 20 | 17,683 | Good rule: see a value before, act, see it change. `gm qa drive` covers it. Only its text was read, not its script. |
| [game-playtest](https://github.com/openai/plugins/tree/HEAD/plugins/game-studio/skills/game-playtest) (skill) | none found | Dec 23 | 12,973 | Advice only |
| [qa-game](https://github.com/PlayableIntelligence/game-creator/tree/HEAD/skills/qa-game) (skill) | MIT in the skill, none on the repo | Nov 4 | 409 | Needs hooks inside each game. Good idea: doing nothing must not win. |
| [Bombadil](https://github.com/antithesishq/bombadil) (explores web pages by itself) | MIT | Dec 21 | 4,318 | Worth a trial on the app's own pages. Not tried on canvas games. |
| [gremlins.js](https://github.com/marmelab/gremlins.js) (random input) | MIT | March 2023 | 9,103 | No push for over three years |
| [Toxiproxy](https://github.com/Shopify/toxiproxy) (network faults) | MIT | Dec 22 | 12,620 | Not needed yet: `gm qa room --local --link bad` simulates delay and loss |
| [memlab](https://github.com/facebook/memlab) (memory leaks) | MIT | Dec 23 | 5,110 | Later: no fault in this list needed it |

Three ideas the designs rest on:

- **Control run.** Chromium's commit queue repeats a failed test without the change and ignores the failure if it still fails ([commit queue docs](https://chromium.googlesource.com/chromium/src/+/main/docs/infra/cq.md)).
- **Modelled network.** Lighthouse's simulated throttling varies less from run to run than throttling the browser, and is about 6 to 13 % less accurate ([Lantern](https://github.com/GoogleChrome/lighthouse/blob/main/docs/lantern.md)).
- **Exploring for coverage.** Agents rewarded for reaching new states find problems in large 3D scenes ([Gordillo and others, 2021](https://arxiv.org/abs/2103.13798)). They need training, so a simple loop over the declared inputs comes first.

## Decisions

**Decided**
- A QA skill ships only after it fails on a build with a real past fault and passes on the current one.
- Game stability comes first; the skills follow after the release.

**Proposed**
- Build in this order: `/gm-qa-control` (#4086), `/gm-qa-reach` (#4087), `/gm-qa-slow-phone` (#4090).
- Add no dependency: all three build on `gm qa` and `gm-verify`.

**Open**
- Sound and two devices (#4088): one skill or two. Recommended: two checks in `gm qa`, no new skill.
- The size limit for a first visit. Recommended: today's size of each game, lowered with each improvement.
- Whether a red control run may block a release. Recommended: no, it asks a person to look at the check.
