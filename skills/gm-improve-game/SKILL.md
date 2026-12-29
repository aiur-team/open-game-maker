---
name: gm-improve-game
description: Use for '/gm-improve-game', "make this game feel better", "more satisfying", "more immersive", "juicier", or a deep research project on how a finished or playable game could become more rewarding to play. Plays the game, researches game feel, reward, flow, sound, motion and pacing with a swarm of specialists, prototypes different directions, compares them by playing, and ends in a /gm-build-order of all improvements. For one named feel fault use gm-game-feel.
---

# gm-improve-game

`/gm-improve-game [game]`. Without a name: the game of the current checkout.

## The assignment

The creator's words, 2026-12-28. This is the job; the sections below only say how to do it in OGM.

Conduct an extensive, multidisciplinary research project on how to make our game feel significantly more satisfying,
immersive, responsive and emotionally rewarding.

Start by playing the game and deeply understanding its identity, mechanics, systems, progression, pacing, core gameplay
loops and intended player experience.

Spawn a swarm of specialized agents to independently research:

- Neuroscience of dopamine release, anticipation and reward prediction.
- Cognitive psychology, intrinsic motivation and player behavior.
- Flow states, challenge, mastery and perceived competence.
- Psychoacoustics and emotionally satisfying sound design.
- Game feel, juiciness and multisensory feedback.
- Visual perception, motion, animation and temporal dynamics.
- Emotional pacing, tension, relief, discovery and surprise.
- Sensory adaptation, habituation and cognitive overload.

Find actual scientific papers, PhD dissertations, GDC presentations, developer interviews, postmortems and technical
breakdowns. Research successful games both inside and outside our genre.

Identify every meaningful interaction and emotionally significant moment in our game. Understand what makes each one
rewarding, what currently limits its potential and how it could be improved.

Investigate the relationship between anticipation, execution, feedback and aftermath.

Explore improvements across audio, visuals, animations, physics, camera behavior, environmental reactions, UI, controls,
progression, timing, haptics and the underlying gameplay mechanics.

Consider how these systems interact with each other. Understand when introducing additional stimuli improves the
experience and when removing them creates a stronger emotional response.

Develop multiple fundamentally different creative directions for the highest-impact opportunities. Build functional
prototypes and compare them against the existing implementation through actual gameplay.

Evaluate immediate satisfaction, long-term enjoyment, responsiveness, readability, emotional impact and sensory fatigue.

Challenge your assumptions, cross-reference your findings and distinguish scientific evidence from creative hypotheses.

Preserve the game's unique identity and artistic direction throughout the process.

The ultimate goal is to create an experience where the act of playing is inherently rewarding, where every interaction
feels intentional and where the most meaningful moments become genuinely memorable.

Create a /gm-build-order of all improvements.

## How it runs in OGM

Work in `games/<slug>/docs/research/improve-<date>/` (a game with its own repository: `docs/research/improve-<date>/`
there). Videos and pictures go to `assets-local/research/improve-<slug>/`, never into git. A private game's findings,
pictures and name stay in its private repository; outside searches use general words, never its name or its text.

Nothing here changes what players have. Prototypes live on a **draft** pull request that is never marked ready and never
merged; people try them through its preview link. What wins ships later, through its own ticket.

### 1. Play, then write `identity.md`

Load `gm-core`, `gm-research` (what OGM already knows, decided items, how to study other games) and `gm-playtest`.
Play the real build in the app: a newcomer's first ten minutes, a full session of every mode, and a stretch far into the
game, by touch at phone and tablet size and with keyboard, mouse and controller
(emulated where there is no device: `gm-qa`, pages `one-input.md` and `android.md`). Record video with sound. Write one page: what the game is, for whom, its loops,
its look and sound, what the creator has decided, and **what must not change**. Every agent gets this page.

Beside it write `moments.md`, one row per interaction and per emotional moment, from tapping Play to coming back the
next day: when it happens and how often, anticipation, execution, feedback, aftermath (each as it is now, with a video
time and measured numbers: input to first change on screen, length, loudness, how many things move at once), what makes
it rewarding, what limits it.

### 2. Research, in parallel

One agent per topic of the list, plus one for successful games in the genre and one for games outside it. Each gets
`identity.md`, `moments.md` and one topic, runs `deep-research` where installed, and works without seeing the others.
Each writes `research/<topic>.md`: at most fifteen findings, each with

- the claim, and the source it was **opened** at (link, author, year; a talk with its time). Never from memory. A
  source that couldn't be opened is listed as not read;
- its kind: replicated research, single study, review, expert practice, or the agent's own hypothesis; for studies also
  who was tested and whether that carries over to this game;
- which rows of `moments.md` it speaks to, what it would change there, and whether that adds or **removes** something;
- what result would prove it wrong.

Popular claims about dopamine are often wrong: check what the study measured. Then one fresh agent cross-checks: where
topics contradict, where several rest on one source, which claims fall. It writes `findings.md`; evidence and hypotheses
stay in separate lists.

### 3. Directions and prototypes

Rank the moments by how often and how strongly players meet them, the distance to what they could be, and cost. For the
top three to five, write at least three directions that differ in kind, not in amount, one of which takes stimuli away.
Say what each does to its neighbours: a louder hit makes the next one quieter.
For a direction that changes a rule, look through `gm skills search --kind mechanic <words>` first.

Build each as a playable variant behind a scenario or URL knob on the same build (`gm-editor-tuning`), with the current
version as one of the variants. Load the skill of what you touch: `gm-game-feel`, `gm-audio`, `gm-vfx`,
`gm-sprite-animation`, `gm-combat`, `gm-progression`, `gm-ui-hud`, `gm-controls`, `gm-performance`. Agents who edit the
same files share one worker.

### 4. Compare by playing

Play every variant and the current version in the same situations, in changing order, by someone who didn't build it.
Judge each of the six points of the assignment on its own, with the reason. Measure what can be measured: input delay,
frame times on a slow phone, loudness, time until the state can be read. For fatigue play at least twenty minutes and
count how the moment feels at the hundredth time. Check it with sound off and with reduced motion and shake.

An agent doesn't feel satisfaction: call its verdicts judgments, and let people decide on taste. Post the best two
variants against the current version as one playable round (`gm-design-review`, from the draft's preview link: skip its
step that marks the pull request ready), with a recommendation, and go on
meanwhile. Drop what loses, also when it was expensive; write down why.

### 5. `/gm-build-order`

Every improvement worth making goes in, prototyped or not, each with its moment, evidence or hypothesis, size and how
playing will prove it. Load [gm-build-order](../gm-build-order/SKILL.md). What any game could use becomes a core ticket.
Finish with a short report: the three changes that matter most, what was tried and dropped, what is still only a guess,
and links to the prototypes.

Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool:
[Other tools](../gm-core/SKILL.md#other-tools).
