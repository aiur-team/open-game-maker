> Source: login kevinweaver2 · artifact "Aiur + OGM: dashboard, app UI and build queues" · https://claude.ai/artifact/JrE7mq8B8eqtGwkah4MBic · last version 2026-12-04T05:58:38Z. Converted from the artifact (Claude Design canvas) to Markdown on 2026-12-15: the aiur pages only. Screens are templated design mocks, so `{{…}}` placeholders stand for live data; visual layout is not reproduced.

# aiur dashboard (design canvas, consolidated 2026-12-02, combined with OGM 2026-12-04)

This is the newest design for the aiur dashboard. It is a design prototype, not the running dashboard: no screen connects to a daemon. The canvas also holds the OGM app pages (16 OGM pages, not converted here) and both build queues. It supersedes the its.everdred canvases "aiur: all pages (consolidated 2026-12-02)" (https://claude.ai/artifact/349EpzR8aCC81EXMGexAy7), "Aiur Dashboard" (https://claude.ai/artifact/DUDFw4Vea9PSF9aTw44oBH) and "aiur dashboard — Workflows, review policy, gateways (2026-11-30)" (https://claude.ai/artifact/CTpk1cvxjSWhWhX359gijL).

Design system: "Aiur" (https://claude.ai/artifact/LEeeCtv9o1hrgQST6Q2G5g), copied into the canvas 2026-12-02.

## Canvas pages

- aiur · Pages · desktop
- aiur · Pages · phone
- aiur · Voice states
- aiur · Components
- aiur · Open choices
- OGM · Start
- OGM · Games
- OGM · New Game
- OGM · New Game: sound
- OGM · Play
- OGM · Edit
- OGM · Play / Edit test
- OGM · Review & activity
- OGM · Catalogue
- OGM · Settings & admin
- OGM · Future
- OGM · Landscape & desktop
- OGM · Open choices
- OGM · Coverage
- OGM · System
- OGM · Build Queue
- aiur · Build Queue

## aiur screens

### aiur · Pages · desktop

- `Main.dc.html`: Build (1440×1800)
- `Commands.dc.html`: Commands (1440×1500)
- `CommandsOpen.dc.html`: Commands · open card (1440×1800)
- `Chat.dc.html`: Ticket chat (1440×1400)
- `WorkflowTypes.dc.html`: Workflow types, start, progress (11-30) (1440×1260)
- `WorkflowInstance.dc.html`: Workflow instance · OGM feature (11-30) (1440×1640)
- `WorkflowBackend.dc.html`: Workflow instance · backend (11-30) (1440×1080)
- `Gateways.dc.html`: Gateways and build queue (11-30) (1440×1460)
- `Allocation.dc.html`: Allocation (1440×1300)
- `Voice.dc.html`: Voice (1440×1000)
- `Analytics.dc.html`: Analytics (1440×2650)
- `Khala.dc.html`: Khala (1440×1000)
- `Streamdeck.dc.html`: Streamdeck (1440×1150)

### aiur · Pages · phone

- `CommandsPhone.dc.html`: Commands · phone (390×1900)
- `CommandsSinglePhone.dc.html`: Commands · one waiting · phone (390×2000)
- `CommandsAnsweredPhone.dc.html`: Commands · answered · phone (390×1700)
- `CommandsEmptyPhone.dc.html`: Commands · empty · phone (390×1100)
- `ChatPhone.dc.html`: Ticket chat · phone (390×2300)
- `WorkflowPhone.dc.html`: Workflow instance · phone (11-30) (390×1900)
- `AllocationPhone.dc.html`: Allocation · phone (390×2400)

### aiur · Voice states

- `VoiceIdle.dc.html`: Voice · Idle (1440×1000)
- `VoiceListening.dc.html`: Voice · Listening (1440×1000)
- `VoiceSpeaking.dc.html`: Voice · Speaking (1440×1000)
- `VoiceBargeIn.dc.html`: Voice · BargeIn (1440×1000)
- `VoiceText.dc.html`: Voice · Text (1440×1000)
- `VoiceError.dc.html`: Voice · Error (1440×1000)
- `VoiceTimeOut.dc.html`: Voice · TimeOut (1440×1000)
- `VoiceIdlePhone.dc.html`: Voice · Idle · phone (390×1700)
- `VoiceListeningPhone.dc.html`: Voice · Listening · phone (390×1700)
- `VoiceSpeakingPhone.dc.html`: Voice · Speaking · phone (390×1700)
- `VoiceBargeInPhone.dc.html`: Voice · BargeIn · phone (390×1700)
- `VoiceTextPhone.dc.html`: Voice · Text · phone (390×1700)
- `VoiceErrorPhone.dc.html`: Voice · Error · phone (390×1700)
- `VoiceTimeOutPhone.dc.html`: Voice · TimeOut · phone (390×1700)

### aiur · Components

- `Sidebar.dc.html`: Sidebar (11-30 Workflow pages) (188×900)

### aiur · Open choices

- `OpenChoices.dc.html`: Open choices (1440×1400)

### aiur · Build Queue

- `AiurBuildQueue.dc.html`: aiur Build Queue (1440×5040)

## Open choices (verbatim)

### Open choices

**Workflows and Gateways: own pages, or lenses on Build?**

The 12-02 dashboard shows Workflows and Gateways as lenses in Build's More row, and its ten-view nav has no Workflows or Gateways item. The 11-30 canvas has dedicated pages: Workflow types, Workflow instance, backend instance, phone and Gateways and build queue. They are kept here until you choose.

**One look for every page.**

The 12-02 pages use the OCC stylesheet and the mobile-first page kit (ax-mobile.css). The 11-30 Workflow and Gateways pages still use the Aiur design system (aiur.css, with a Light tweak for the tan paper theme) and their own sidebar. Choose whether they move to the 12-02 kit or the dashboard moves to the design system.

**Ticket conversation.**

The 11-30 "Ticket conversation with review cards / timeline" is superseded by the 12-02 Ticket chat, which has review cards and a timeline. Check that nothing from the 11-30 page was dropped.

**Command review policy.**

The 11-30 "Command Requests with review policy" page is superseded by the 12-02 Commands list, whose open card carries the review policy in its side rail.

**Alerts and Weekly report are left out.**

You asked PC-Aiur to delete both pages as duplicates of Commands. Its deletion is staged and waits for your OK. The 11-30 "Stalled roots and alerts" and "Weekly optimization report" pages are left out too.

**Voice.**

The 11-30 voice screen (with a Light tweak) is superseded by the 12-02 Voice page and its seven states. The separate "aiur voice conversation page (2026-11-30)" canvas is empty.

## Screen text

Text extracted from each aiur screen, in reading order. Repeated template rows are kept as in the source.

### Build (main page)

```text
aiur
Pause all agents
Switch theme
Gruvbox palette
Build
All agents paused
Build31 Commands{{inboxCount_}} Analytics Khala Voice Streamdeck
APIs2 APIs
{{p.who.mono_}}{{p.who.name_}}{{p.who.accN_}}
{{l.tag_}}{{l.pc_}}{{l.reset_}}/{{l.win_}}{{l.usd_}}not observed
Models
{{usage.n_}}
{{p.who.mono_}}{{p.who.name_}}{{p.who.accN_}}
{{l.tag_}}{{l.pc_}}{{l.reset_}}/{{l.win_}}{{l.usd_}}not observed
Daemon offline · last heartbeat 6 min ago (14:14). Showing cached state — agent states and usage may be stale.
Reconnect
{{feat.label_}}
Done{{feat.done_}}
Weighted{{feat.pct_}}
Scope · original → now{{feat.scope_}} {{feat.added_}}
Focus
Compact
{{ep.label_}}{{feat.also_}}
{{v.label_}}
Filter & sort {{bx.n_}}
Filter & sort
{{g.label_}} {{g.n_}}
Clear
More {{bx.n2_}}
{{o.label_}}
SortPriorityAgeBlocks
Group by
{{x.label_}}
{{g.label_}} {{g.n_}}
Fast lane 3/7Shares
{{o.label_}}
{{k.label_}}
{{z.label_}}
Live
−
{{zv_}}
+
Loading build timeline…
TicketTitleEpicStateAgentProgressDeps
{{s.label_}}{{s.sub_}}
{{r.num_}} {{r.title_}} {{r.ep_}} {{r.st_}} {{r.mName_}}— {{r.pct_}}{{r.mu_}} {{r.dp_}}
Load earlier day
{{col.label_}}{{col.count_}}
{{c.lxMach_}}
{{c.num_}}{{c.title_}}
{{c.num_}}{{c.cx_}}
{{c.title_}}
{{q.text_}}
{{c.stA_}}{{c.stB_}}
No tickets
Show {{col.moreN_}} more
{{board.laneG_}}
{{ln.label_}}{{ln.count_}}
History {{board.secs.hist.head_}}{{board.secs.hist.loaded_}}
{{c.lxMach_}}
{{c.num_}}{{c.title_}}
{{c.num_}}
{{c.num_}}{{c.cx_}}
{{c.title_}}
{{c.t1_}}
{{c.t2_}}
{{c.hrs_}}{{c.pts_}}
{{q.text_}}
{{c.stA_}}{{c.stB_}}
{{m.label_}}
{{m.sub_}}
{{m.label_}}
{{lb.day_}}{{lb.t_}}
Live{{board.band.time_}}
{{b.label_}}
{{board.band.eta_}}
No agents are working right now.
{{c.lxMach_}}
{{c.num_}}{{c.title_}}
{{c.num_}}
{{c.num_}}{{c.cx_}}
{{c.title_}}
{{c.t1_}}
{{c.t2_}}
{{c.hrs_}}{{c.pts_}}
{{q.text_}}
{{c.stA_}}{{c.stB_}}
Planned {{board.secs.plan.head_}}
{{c.lxMach_}}
{{c.num_}}{{c.title_}}
{{c.num_}}
{{c.num_}}{{c.cx_}}
{{c.title_}}
{{c.t1_}}
{{c.t2_}}
{{c.hrs_}}{{c.pts_}}
{{q.text_}}
{{c.stA_}}{{c.stB_}}
{{m.label_}}
{{m.sub_}}
{{m.label_}}
{{lb.day_}}{{lb.t_}}
Not queued {{board.secs.nq.head_}}
{{c.lxMach_}}
{{c.num_}}{{c.title_}}
{{c.num_}}
{{c.num_}}{{c.cx_}}
{{c.title_}}
{{c.t1_}}
{{c.t2_}}
{{c.hrs_}}{{c.pts_}}
{{q.text_}}
{{c.stA_}}{{c.stB_}}
{{m.label_}}
{{m.sub_}}
{{m.label_}}
{{lb.day_}}{{lb.t_}}
Dependency tree{{tree.sub_}}
Close
{{n.num_}}{{n.title_}}{{n.st_}}
{{daemon_}} ClearedPendingPlanned estimate
Demo data{{o.label_}}
##### {{mhead.num_}}{{mhead.title_}}
{{mhead.stLabel_}} · {{mhead.pct_}}{{mhead.epLabel_}}{{mhead.feat_}}{{mhead.pts_}}
{{mhead.agName_}}
{{mhead.prn_}}
{{it.label_}}{{it.sub_}}
Open
{{it.at_}}
{{it.text_}}
{{it.at_}}
{{it.text_}}
{{it.name_}}{{it.arg_}}{{it.res_}}
{{it.file_}}{{it.add_}} {{it.del_}}
{{ln.text_}}
New activity
{{mbody.typingText_}}
{{mbody.endText_}}
Should in-flight retries be restored after a daemon restart, or stay process-local?
Persist to disk, rehydrate on bootrecommended
Keep process-local
{{mbody.tip.label_}}{{mbody.tip.at_}}
{{mbody.src_}}
{{mbody.sum_}}
{{c.text_}}
Scope
{{x.x_}}
Done when
{{x.x_}}
{{f.k_}}{{f.v_}}
Depends on
{{x.num_}}{{x.title_}}
Unblocks
{{x.num_}}{{x.title_}}
Add to queue
{{conv.emoji_}}{{conv.num_}}{{conv.model_}}
##### {{conv.title_}}
{{conv.phase_}}{{conv.elapsed_}} Open live conversationRemote control off
tool call{{m.text_}}
{{m.text_}}
{{m.label_}}
{{m.text_}}
Read-only mirror · you're viewing this conversation, not participating.
{{axPop.head_}}
{{r.k_}}{{r.v_}}
```

### Commands

```text
aiur
Pause all agents
Switch theme
Gruvbox palette
Commands
All agents paused
Build31 Commands{{inboxCount_}} Analytics Khala Voice Streamdeck
{{eye_}}
### Commands
Answer by voice
Blocking{{k.block_}}work stops until you answer
Tickets held{{k.held_}}
Oldest wait{{k.oldest_}}
push again at 4h
Answered today{{k.ans_}}median answer 9 min
Review policy mismatch on #{{mm.id_}} · {{mm.repo_}}{{mm.warn_}}
Open #{{mm.id_}}
{{t.label_}}{{t.n_}}
{{f.label_}}{{f.n_}}
#### No Commands wait
Agents work without you. A new Command sends a push.
Open Build
Answered today · {{k.ans_}}
#### No Commands match
Clear filters
Command{{colWait_}}{{colHeld_}}
{{c.q_}}{{c.proj_}}#{{c.id_}}{{c.meta_}} {{c.wait_}} {{c.stat_}}{{c.statLbl_}}
{{c.lvlLbl_}}{{c.repo_}}asked by {{c.by_}}
{{c.why_}}
now
mock #3new
{{o.k_}} {{o.t_}}{{o.s_}} best
Note with your choice (optional)
Send {{c.choice_}}
VoiceDiscuss
{{c.ansWho_}}{{c.ansHow_}} · {{c.ansAt_}}
“{{c.note_}}”
{{d.t_}}{{d.at_}}
{{c.impactT_}}Build ›
#{{t.id_}}{{t.t_}}{{t.st_}}
{{c.noHeldT_}}
Review policy · effective
{{c.polT_}}Source: {{c.polSrc_}}
mismatch{{c.warn_}}
History · {{c.histN_}}
{{e.t_}} · {{e.who_}}
{{e.at_}}
Review policy by repo · effective now
{{r.repo_}} · {{r.t_}}{{r.src_}}
```

### Ticket chat

```text
aiur
Pause all agents
Switch theme
Gruvbox palette
Workflows
All agents paused
Build31 Commands{{inboxCount_}} Analytics Khala Voice Streamdeck
#8341 · prototype · 4 / 6
### Cellar torchlight
Talk
MapChatTimeline
urgent · holds build17:48
#### Smaller torch sprite on phone?
4× phone budget+1.4 s loaddesktop keeps full
Use smaller
Keep full
Answer by voice
Answered · smaller sprite on phone
Today
you · 14:02 · voice
Cellar entrance is too dark. Torches either side; door readable from across the room.
Claude · concept · 14:06
Torches + warm door light. Mock first.
Mock #1“Door unreadable”
changes
back to Requirements #2
Mock #2brighter door
approved
Flicker 0.6 Hzdefault in use · change any time
{{f.label_}}
● REC 0:14walk-up
Codex · lane A · 17:31
Door reads at 8 m.
Active
A · scene62%
B · audio30%
Timeline · 14:00–18:00
Concept
Requirements
Mock
Lane A
Lane B
doneactivewaiting on you
```

### Workflow types, start, progress (11-30)

```text
aiur Workflows Live PC · NUC
Types · running instances · start
### Workflows
Types
Running · 29
History
Workflow typesone definition, run by Claude or Codex adapters
Type
Stages
Adapters
Running
Median
{{t.label}}{{t.id}} · {{t.ver}}
{{t.count}}
{{t.adapters}}
{{t.running}}
{{t.median}}
Selected type{{sel.id}}
#### {{sel.label}}
{{sel.blurb}}
{{s.n}} {{s.name}} {{s.gate}}
Start an instance
Ticket
Repository
ogm-gameaiurogm-assets
Machine
Auto · scheduler picksPCNUC
Review policy
Inherit · repo defaultRequire human merge approvalNo human review
Include visual mock
Include in-engine prototype
Effective: human approval at mock, prototype and merge
Start workflow
Running instances5 of 29 · sorted by queue position
Ticket
Type
Progress
Waiting on
Machine
Elapsed
#8341 Cellar torchlight
ogm-feature
4/6 prototype
2 lanes running
NUC
3h 52m
#8322 Delegate claims
deliver
4/5 CI + land
CI · ≈6m
PC
2h 18m
#8347 Blobs: rejoin after drop
ogm-feature
2/5 requirements
your answer · blocking
NUC
1h 05m
#8356 Fix stale usage after reset
fast-lane
2/3 CI + land
CI
PC
24m
#8288 Asset index migration
deliver
2/4 work
error · holds 11
NUC
1d 2h
CLIsame records as this page
$ aiur workflows types $ aiur workflows start ogm-feature #8360 --skip mock $ aiur workflows status #8341 4/6 prototype · lanes A 62% B 30% · next gate: playtest (you) $ aiur workflows attempts #8341 --stage mock #1 rejected 14:48 “door unreadable” · #2 approved 16:42 $ aiur workflows export deliver --format claude|codex
Agents read and advance the same instance; a stage moves only on a Command Request outcome or a check result.
```

### Workflow instance · OGM feature (11-30)

```text
aiur Workflows ogm-game · #8341 Live PC · NUC
Workflow instance · OGM feature v3 · started 14:04
### #8341 Cellar entrance torchlight
Goblin Cellar ogm-game NUC · holds cellar assets Human review: creative gates + merge stage 4 of 6 3h 52m since request
Map
Chat Timeline
Pause ticket
Original requestvoice · 2026-11-29 14:02 · Khala thread
“The cellar entrance is too dark. Add torches either side and make the door readable from across the room.”
Agent interpretationRequirements #2 · approved 15:20
Two wall torches with flicker; warm key light on the door; door silhouette must read at 8 m in-game on desktop and phone. Existing cellar navigation and save points must not change.
Stages solid line = dependency met · dashed = pending · gates come from Command Requests done active moved back
Concept
CLScope + reference board
18m work · 6m slot wait
No gate (agent)
Requirements
#1Torches + door glow
14:31 · superseded
#2+ door reads at 8 m
reopened by Mock #1 review
Nonblocking · agent default
Visual mock
#1 rejected14:48
“Door unreadable” → back to Requirements
#2 approved16:42
Blocking · you · approved
In-engine prototype
CXLane A · scene build
Codex · NUC · 62% · 31m
CLLane B · torch audio
Claude · NUC · 30% · 12m
Blocking · you · joins A + B
5Implementation
Ship scene + audio, PRself code review in-lane
needs #8338 asset import · merged
Human merge approval (repo policy)
6QA + verification
Verify in running game/cellar · desktop + phone · regression pack · matches Mock #2
Evidence required · fail → stage 5
Path Concept→ Requirements #1→ Mock #1 ✕ back to Requirements #2→ Mock #2 ✓→ Prototype (now) Compare Mock #1 ↔ #2
Stage timingfrom Flow events · measured from the original request
work 2h 04myour review 1h 12mCI 9mslot 6mdependency 19m
Stage
Tries
Active
Waiting
Waiting cause
Total
Concept
1
18m
6m
worker slot on NUC
24m
Requirements
2
31m
10m
revision after Mock #1
41m
Visual mock
2
46m
1h 12m
your review (blocking gate)
1h 58m
Prototype
1
29m
18m
#8338 asset import, then CI
47m ▸
Implementation
–
not started
–
QA + verification
–
not started
–
Active agents2 of 6 NUC slots
CX
Codex · Lane A scene build
NUC · since 17:02 · last capture 17:31
running
CL
Claude · Lane B torch audio
NUC · since 17:21 · helper agent: sound search
running
Next reviewsCommands ›
blockingPrototype playtest · after lanes A + B join≈40m
blockingMerge approval · ogm-game policyafter stage 5
nonblockingFlicker rate default 0.6 Hz · reversibleanswer any time
Progress artifactsfrom normal worker captures · reused by review and QA · earlier attempts kept
All
Current stage
Recordings
14:20 · Concept
Before · current build
14:48 · Mock #1
Rejected · “door unreadable”
16:30 · Mock #2
Approved 16:42
● REC 0:1417:31 · Prototype · Lane A
In-engine walk-up · 62%
next capture at join
QA evidence goes here
```

### Workflow instance · backend (11-30)

```text
aiur Workflows aiur · #8322 Live PC · NUC
Workflow instance · Deliver a ticket v2 · started 09:12
### #8322 Delegate claims across machines
Gateways aiur PC Human review: off · checks gate merge stage 4 of 5 2h 18m since request
Map
ChatTimeline
Stagesthe workflow type picks stages from the work: no UI paths touched, so no mock or prototype
Frame + plan
CXPlan: claim lease over gateway RPC
22m · 1 delegated decision
Delegated · Executor
Visual mock
Skippedrule: no files under src/lib/aiur_web or assets
Work + self-review
#1Lease + handoff RPC
PR #8351 opened after focused checks
#2Release lease on NUC restart
from failed verification · 18m
Code review in-lane (ce-code-review)
CI + land
CIFull suite · 14 of 20 jobs
head 3f9c2e1 · ≈6m left
CLDeep review (parallel)
approved 11:20 · no blockers
Merge when checks pass
5Verify in product
#1 failed10:41
NUC restart left lease held 5m → back to Work
#2 two-machine dispatch testclaim on PC, hand to NUC, restart NUC
Deterministic check · evidence log
Stage timing2h 18m total
work 1h 24mCI 37mslot 10mdelegated decision 7m
Stage
Tries
Total
Waiting cause
Frame + plan
1
29m
Executor answered lease timeout question
Visual mock
–
0m
skipped by rule
Work + self-review
2
1h 06m
slot on PC (game yield 10m)
CI + land
2
31m ▸
full CI on merge ref
Verify in product
1
12m
failed · returned to Work
Evidencebackend work shows logs, not screenshots
verify #110:41 · NUC
gateway.claim #8329 lease=pc ttl=300s nuc restart 10:38:02 dispatch #8329 refused: lease held by pc (5m)
focused checks09:58 · PC
gateway claim tests 18/18 · lease handoff tests 7/7
verify #2 dispatch log attaches here
```

### Gateways and build queue (11-30)

```text
aiur Gateways Live PC · NUC
Machines · repositories · one ordered build queue
### Gateways
14 of 16 workers active · 62 to go · ETA 51h
PC
PCdaemon 24bcf1e · upgrade window 18:00
online
Workers
8 / 10
Reposaiurogm-game
ProvidersCodex firstClaude fallback
Rulesyields to games · cap 4no game assets
NU
NUCdaemon 24bcf1e · upgrade window 18:30
online
Workers
6 / 6
Reposogm-gameogm-assets
ProvidersCodex firstClaude fallback
Holdsgame assets 38 GBtwo-browser rig
Build queue
fast lane 3 · max 7ceiling 50% of 14 active · not reserved
fast lane in use 3unused fast room → ordinary workordinary 11
Ticket
Initiative
Machine
State
1
#8290 Helper exit ends main worker defect
aiur ops
PC
running
2
#8291 Review-round merge closes ticket defect
aiur ops
PC
running
3
#8292 Blocked with no alert defect
aiur ops
PC
review
↯
#8356 Stale usage after reset fast
aiur ops
PC
CI
4
#8322 Delegate claims across machines
Gateways
PC
CI
5
#8341 Cellar entrance torchlight
Goblin Cellar
NUC
prototype
6
#8347 Blobs: rejoin after drop
Blobs
NUC
your answer
↯
#8358 Fix lobby button overlap fast
Blobs
NUC
running
7
#8333 Voice review cards in OGM chat
OGM Core
PC
running
8
#8294 Native Workflows engine
Workflows
PC
running
9
#8288 Asset index migration
OGM Core
NUC
error · holds 11
10
#8329 Cellar shop sign set
Goblin Cellar
NUC
ready
↯ fast-lane items skip bulk merge batches; eligibility checked by code (≤2 points, no migration, no policy files)
Reorder…
Delegation across machineslast 24 h
#8329PC→NUC10:44
Needs cellar assets. Lease handed over; PC worker released.
#8333NUC→PC09:20
No assets needed; NUC full. Takes OGM Core overflow on PC.
#8288NUCyesterday
Cannot move: needs assets. One alert raised.Open alert ›
Repositories
Repo
Runs on
Open
aiur
PC
24
ogm-game
NUC · PC
31
ogm-assets
NUC only
7
Effort shares ›
```

### Allocation

```text
aiur
Pause all agents
Switch theme
Gruvbox palette
Gateways
All agents paused
Build31 Commands{{inboxCount_}} Analytics Khala Voice Streamdeck
Shares are effort priority, not quotas
### Allocation
MachinesAllocation
3
NUC · 6 workers
#### On target
actual · target (tick)
Goblin Cellar34% · 33%
Blobs33% · 33%
OGM Core33% · 33%
2
PC · 10 workers
#### aiur +12
3 urgent defects outrank shares
aiurdefects62% · 50%
OGM Core38% · 50%
Queue · by initiativeFull queue ›
1
aiur · urgent defects
3 · PC
2
Gateways
6 · PC
3
Goblin Cellar
9 · NUC
4
Blobs
7 · NUC
5
OGM Core
14 · NUC · PC
6
Workflows
11 · PC
7
Command review
5 · PC
Why it runs there
#8341NUCassets
#8333PCNUC full · share room
#8347NUCtwo-browser rig
#8294PCrepo · queue order
#8344NUCpinned by you
#8352—blocked by #8288
New initiative · asked once
Queue position
{{p.label_}}
Effort share
{{p.label_}}
Edit shares
```

### Voice

```text
aiur
Pause all agents
Switch theme
Gruvbox palette
Voice
All agents paused
Build31 Commands{{inboxCount_}} Analytics Khala Voice Streamdeck
Voice · #8341 · OGM feature
### Cellar torchlight
Ticket chat
{{label_}}
{{live_}}
{{note_}}
What is #8341 waiting on?
Answer the sprite review
Note for Codex
Chat
{{c.label_}}
Session{{left_}} · 38 min today
realtime ≈ $0.18text ≈ $0.04
waiting on you17:48
Smaller torch sprite on phone? Say the answer. Aiur drafts it; you confirm.
draft · needs OK→ Command #8341
Half-size torch sprite on phone. Full sprite on desktop.
Confirm
Edit
Discard
Sent to the Executor
Transcript · posts to ticket chat
you · 17:52
Where is the torch work at?
Aiur · from agent reports
Lane A filmed a walk-up: door reads at 8 m. Lane B on audio. One review waits on you.
you · 17:53
Smaller sprite on phone, full on desktop.
```

### Analytics

```text
aiur
Pause all agents
Switch theme
Gruvbox palette
Analytics
All agents paused
Build31 Commands{{inboxCount_}} Analytics Khala Voice Streamdeck
{{k.label_}}{{k.val_}}{{k.sub_}}
Zoomed to {{zoomRange_}} — drag any time chart to zoom
Reset zoom
##### Tickets
Lifecycle per ticket — queued → in-progress → review → merged. Click a bar for the ticket.
##### Per-unit CPU
Stacked CPU across the Executor and every unit. The machine ceiling caps the stack.
Tickets
All
None
{{g.label_}}
{{c.num_}}
##### Concurrency vs cap
Active units against the cap. Shaded band is wasted headroom.
##### Memory over run
Aggregate memory against the host ceiling — the real limiter on running more units.
##### Cost per ticket
CPU-seconds burned per ticket. Toggle to rank by peak CPU or peak memory.
{{b.label_}}
##### Burn-up
Cumulative tickets merged against total scope.
##### Complexity breakdown
Ticket count by complexity tier with average wall-clock.
{{modal.emoji_}} {{modal.num_}} {{modal.vendor_}}{{modal.cxText_}}{{modal.mid_}}{{modal.effort_}}
##### {{modal.title_}}
{{modal.phaseLabel_}}{{modal.runtime_}}
View command
Read chat
Remote control Open in GitHub
Ticket description
{{modal.desc_}}
Dependencies
Blocked by
{{t.num_}}{{t.title_}}
Blocking
{{t.num_}}{{t.title_}}
Progress
{{modal.pctL_}}
Latest: {{modal.latest_}}
Logs
{{ev.btext_}}
{{ev.text_}}
{{ev.at_}}
{{conv.emoji_}}{{conv.num_}}{{conv.model_}}
##### {{conv.title_}}
{{conv.phaseLabel_}}{{conv.runtime_}} Open live conversationRemote control off
tool call{{m.text_}}{{m.text_}}{{m.label_}}
{{m.text_}}
Read-only mirror · you're viewing this conversation, not participating.
```

### Khala

```text
aiur
Pause all agents
Switch theme
Gruvbox palette
Khala
All agents paused
Build31 Commands{{inboxCount_}} Analytics Khala Voice Streamdeck
Conversations{{list.n_}}
{{a.ini_}}{{a.ini_}}{{a.text_}}{{c.title_}}{{c.t_}}{{c.pv_}}
No conversations match.
Preview
Used link
Agent finish
{{a.ini_}}
{{a.ini_}}{{a.text_}}
{{head.title_}}{{head.badge_}}{{head.subText_}}{{head.subOn_}}
Requests{{roster.nReq_}}
{{q.ini_}}{{q.email_}}{{m.name_}}reported
{{g.label_}}
Remove
{{g.av.ini_}}{{g.av.ini_}}{{g.av.text_}}{{g.name_}}{{g.role_}}{{g.n_}}
{{r.av.ini_}}{{r.av.ini_}}{{r.av.text_}}{{r.short_}} {{r.num_}}{{r.title_}}{{r.pct_}}
{{m.name_}}Your agent?
No messages yet
Invite
{{m.d_}}{{m.t_}}
{{m.text_}}
{{m.av.ini_}}
{{m.av.ini_}}{{m.av.text_}}
{{m.name.b_}}Human{{m.name.kid_}}{{m.name.otag.text_}}{{m.name.tail_}}
{{sg.t_}}{{sg.t_}}{{sg.t_}}{{m.react_}}
Not sentRead{{m.at_}}Delivered
{{m.av.ini_}}
{{m.av.ini_}}{{m.av.text_}}
{{m.name.b_}}Human{{m.name.kid_}}{{m.name.otag.text_}}{{m.name.tail_}}
Waiting for approval{{state.label_}}
Back
{{toastText_}}
{{ch.ini_}}You
{{ch.ini_}}{{ch.name_}}
{{ch.name_}}{{ch.ini_}}
{{to.tog.label_}}
{{row.h.ini_}}You
{{row.h.ini_}}{{row.h.name_}}
{{row.h.name_}}{{row.h.ini_}}
{{ch.ini_}}You
{{ch.ini_}}{{ch.name_}}
{{ch.name_}}{{ch.ini_}}
Mention a human or agent
{{to.tog.label_}}
{{det.lbl_}}
×
{{det.heroAv.ini_}}
{{det.heroAv.ini_}}{{det.heroAv.text_}}{{det.full_}}{{det.sub_}}
{{det.agLbl_}}
{{o.av.ini_}}
{{o.av.ini_}}{{o.av.text_}}{{o.short_}} {{o.num_}}{{o.title_}}{{o.pct_}}
Recent in Khala
{{sd.t_}}{{sg.t_}}{{sg.t_}}{{sg.t_}}
{{det.mentionLabel_}}
{{det.heroAv.ini_}}
{{det.heroAv.ini_}}{{det.heroAv.text_}}{{det.short_}} {{det.num_}}{{det.sub_}}
{{det.ownerIni_}}Running on {{det.host_}}{{det.ownerName_}}
{{det.workLbl_}}
{{det.title_}}
{{det.latest_}}
{{kv.k_}}
{{kv.v_}}
Recent in Khala
{{sd.t_}}{{sg.t_}}{{sg.t_}}{{sg.t_}}
@ Mention
Open ticket
New channel
Create
or
Open a channel using Khala
Invite
Type
{{o.l_}}
Approve joins
HistoryHistory
{{o.l_}}
{{pop.link_}}
Channel
History default
{{o.l_}}
Member invites
{{o.l_}}
Delete
Delete channel
Leave
Remove agent
Remove
{{md.l_}}{{md.s_}}
Add agent
Copy link
paste into your agent
KhalaClaude
Release retro
Admin
Sign in with Google
{{cv.emoji_}}{{cv.num_}}{{cv.model_}}
##### {{cv.title_}}
{{cv.label_}}{{cv.runtime_}} Open live conversationRemote control off
tool call{{cm.text_}}{{cm.text_}}{{cm.role_}}
{{cm.text_}}
Read-only mirror · you're viewing this conversation, not participating.
{{tk.emoji_}}{{tk.num_}}{{tk.vendor_}}{{tk.cx_}}{{tk.mid_}}{{tk.effort_}}
##### {{tk.title_}}
{{tk.label_}}{{tk.runtime_}}
View command
Read chat
Remote control Open in GitHub
Ticket description
{{tk.desc_}}
Dependencies
Blocked by
{{d.num_}}{{d.title_}}
Blocking
{{d.num_}}{{d.title_}}
Progress
{{tk.pct_}}
Latest: {{tk.latest_}}
Logs
{{ev.b_}}
{{ev.text_}}
{{ev.at_}}
```

### Streamdeck

```text
aiur
Pause all agents
Switch theme
Gruvbox palette
Streamdeck+
All agents paused
Build31 Commands{{inboxCount_}} Analytics Khala Voice Streamdeck
STREAM DECK
{{k.num_}}{{k.title_}}{{k.statLabel_}}{{k.tag_}}
{{k.label_}}
LIVE
{{k.dir_}}{{k.text_}}{{k.t_}}
SUMMARY
10 live · 20 left
{{strip.build.lbl_}}{{strip.build.r_}}
Claude
{{strip.cs.lbl_}}{{strip.cs.r_}}
{{strip.cw.lbl_}}{{strip.cw.r_}}
Codex
{{strip.xs.lbl_}}{{strip.xs.r_}}
{{strip.xw.lbl_}}{{strip.xw.r_}}
MORE AGENTS
{{strip.num_}}{{strip.title_}}{{strip.stLabel_}}{{strip.pct_}}
BACK
No chat yet.
{{r.dir_}}{{r.text_}}{{r.t_}}
{{r.file_}} {{r.add_}} {{r.del_}}{{r.line_}}
{{r.who_}}{{r.text_}}
‹BACK›‹EVENTS›
{{t.title_}}{{t.body_}}
```

### Sidebar (11-30 Workflow pages)

```text
Build62 WorkflowsNEW Commands3 Gateways2 Models Analytics Projects Voice Experiments
Minerals · Gas
Codex54% 2h/5h
Claude83% 4h/5h
```

### aiur Build Queue

```text
### aiur Build Queue
updated 2026-12-02 05:50Z · 30 tickets
#### 1 · Fleet health, in flight priority 1
Canvas · Alerts artboard
#### Ticket ledger
No ticket may sit idle unseen; stale Tested-head gate still lets PRs through
in-progressP1
The ledger raises stalled events and retries red CI on its own, so the Executor no longer finds idle tickets by hand. #8394 waits on your review; #8470 closes the gap where PRs reach ready-for-review on a stale tested head.
#8394 human-review PR #8421 Ticket ledger: no ticket may sit idle unseen (stalled events, CI-red auto-retry, merge on green, orphaned prefixes)
#8470 in-progress Stale Tested-head handoff gate (#8445) is live but PRs still reach ready_for_review with stale bodies
Canvas · Build artboard, APIs panel
#### GitHub budget
Stop the oversized-body refetch loops that burn the API budget
in-progressP1
Oversized-body refusals refetch blocked_by for closed issues about 1,300 times an hour, and the open-PR listing and merge-group runs loop the same way. Both drain the quota that holds the whole fleet.
#8456 ci-wait PR #8458 Oversized-body refusals refetch blocked_by for two closed issues ~1,300×/h and starve the shared GitHub budget (Kevin felt throttled)
#8460 in-progress PR #8472 Stop the oversized-body refetch loop for the open-PR listing and merge-group runs (follow-up to #8456)
Canvas · Commands artboard
#### Words reach workers
Relayed operator words and Creator verdicts reach running workers on time, once
reworkP1
Relayed operator words and stalled-session rework reasons never reach the worker (#8041), and Creator verdicts arrive late (worst 112 min), never, or twice (#8065). The Commands page is where these answers start.
#8041 rework PR #8042 Relayed operator words and stalled-session rework reasons never reach the worker
#8065 queued Creator verdicts reach running workers late (worst 112 min), never, or twice
Canvas · Weekly report artboard (closest match)
#### CI and retry
Cancelled CI, leftover workspaces and a down DecisionStore stop looping tickets
in-progressP2
Cancelled runs count as failures and send tickets through no-op rework; an ambiguous leftover workspace burns the whole retry budget; a worker handoff fails when the DecisionStore is down. The weekly report is where these loops show up as stalled hours.
#8463 in-progress PR #8471 Cancelled CI runs are treated as failures: tickets loop through no-op rework while nothing reruns CI
#8455 ci-wait PR #8459 Ambiguous leftover workspace burns the whole retry budget instead of being quarantined
#7263 ci-wait PR #7266 Worker handoff fails when the DecisionStore is down, even with no override
#### 2 · Operator surfaces
Repo · docs/design/build-home-conversation (next closest)
#### Executor thread
Operator↔Executor conversation: send API, attachments, wakes, notifications
ci-waitP1
One conversation thread between you and the Executor, with its own send API, attachments, wake events and notifications. No canvas artboard covers it yet; the closest image is the dashboard conversation pane design in the repo.
#8034 ci-wait PR #8430 Operator↔Executor conversation thread: send API, attachments, wakes, notifications and an embeddable component
Canvas · Ticket chat artboard
#### Embeddable parts
Ticket detail API and agent conversation as components host apps can embed
reworkP1
Ticket detail (#8043) and the agent conversation (#7488) become components that other apps embed. #7488 waits on the Converse panel (#4143).
#8043 rework PR #8440 Ticket detail API and embeddable component for host apps
#7488 rework PR #7522 blocked by #4143 Extract the dashboard agent conversation as an embeddable component
Canvas · Voice artboard
#### Voice
Converse panel, history, refresh-on-demand briefing and the Rust VoiceConverse binary
in-progressP1
The voice lane (MP-E5/MP-E6). The Rust VoiceConverse build (#8401) unblocks the briefing refresh (#4088), which unblocks the Converse panel (#4143), history (#4146) and conversation deletion (#4141). Native fork_session per harness (#4094) is independent.
#8401 ci-wait PR #8461 Build and package a Rust executable for VoiceConverse
#4088 in-progress PR #8473 blocked by #8401 MP-E6-C10-T04: Briefing on demand — "Refresh" asks the agent to rewrite its note at the next checkpoint; "Pause and brief me" is the opt-in halt
#4143 blocked blocked by #4088, #4104 MP-E6-C7-T02: Converse panel component and its states
#4146 blocked blocked by #4143 MP-E6-C8-T01: Voice conversation history — per-target list and full transcript view
#4141 blocked blocked by #4146 MP-E6-C6-T04: Operator-initiated deletion of a whole voice conversation (only if E6-OQ5 allows it)
#4094 todo MP-E6-C11-T05: Harness fork_session capability: native fork per harness (Claude, Codex), history copy (OpenAI-compatible), read-only replay fallback
#### Agent sandbox
Confine workers by default, as a reusable package
in-progress
Workers run inside a sandbox by default: their workspace is writable, the repo and network go through explicit allowances, and everything else on the host is out of reach. Packaged so other tools can reuse it.
#8047 in-progress PR #8454 Agent sandbox: confine workers by default, as a reusable package
#### 3 · Hosted aiur
#### Hosted on Railway
Daemon service image, webhooks at a public URL, and a deploy guide
in-progressP1
A daemon service image and Railway template with one state volume and self-healing (#5940). Webhooks then reach the service URL directly, no tunnel (#5951), and a guide covers single and multi-instance deploys (#5954). Both wait on #5940.
#5940 in-progress PR #8462 Hosted: daemon service image and Railway template with one state volume and health/readiness endpoints
#5951 blocked blocked by #5940 Hosted: GitHub webhooks at the service's public URL without a tunnel, per instance
#5954 blocked blocked by #5940 Docs: guide for deploying aiur as a Railway service, single and multi-instance
Canvas · Analytics artboard, cost per ticket
#### Langfuse tags
Tag OpenRouter requests with ticket and turn identity
todoP2
Each OpenRouter request carries its ticket and turn, so Langfuse can show cost per ticket the way the Analytics page does for CPU.
#7503 todo PR #7513 Tag OpenRouter agent requests with ticket/turn identity for Langfuse (via OpenRouter Broadcast)
#### 4 · Build queue: refactor acceptance f5-refactor · f6-units
#### Refactor acceptance
Acceptance QA for MP-E1, MP-R5, U8 and the U-unit program
in-progressP3
The last open steps of the wave-1 refactor sets in the daemon build queue. Each QA ticket waits on the one before it; #3253 is paused.
#3459 blocked blocked by #3456 MP-R5-ACC: MP-R5 acceptance QA
#3487 in-progress blocked by #3416 U8-ACC: U8 acceptance QA
#3498 blocked blocked by #3446 U9-T02: Integrated release acceptance for the U-unit program on latest main, with the before/after census
#3499 blocked blocked by #3498 U-units-ACC: U-units acceptance QA
#3253 paused MP-E1-ACC: MP-E1 acceptance QA
#### 5 · Paused
Repo · website dashboard screenshot (next closest)
#### Nested Build Orders
Optional nested Build Order expansion in the Build view
pausedP4
Expand a Build Order inside another one on the Build page. Paused; draft PR #2663 exists.
#2659 paused PR #2663 Enhancement: optional nested Build Order expansion
Canvas · Build artboard, Models panel
#### Gemini backend
Native Gemini CLI backend after the current release
paused
Add Gemini CLI as a native harness beside Claude and Codex, shown in the Models panel. Paused until after the current release; draft PR #2870 exists.
#2829 paused PR #2870 Add native Gemini CLI backend after the current Aiur release
#### Parked · 381 tickets
No feature label176
Pairing and instance discovery (MP-N2)36
Phone app (MP-N1)31
Area: ci27
Voice (MP-E6)23
Area: daemon20
Phone meta-dashboard (MP-N3)16
Watch apps (MP-N7)9
Encrypted push (MP-N4)7
Command response on phone and watch (MP-N6)6
Lane: acceptance4
Lane: event-bus3
Area: ui3
Stream Deck redesign3
Notification preferences (MP-N5)2
Listener modes (MP-E7)2
Area: integrations2
Lane: size-reduction2
MVP acceptance1
Gateways and remote CLI1
Durable ownership1
Executor session (MP-E3)1
Conversations (MP-E4)1
Commands (MP-E2)1
Lane: harness1
Lane: voice1
Area: cli1
```

