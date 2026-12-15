# Stale and duplicate work audit (2026-12-15)

Trigger: Kevin, 12-15, on review card `ogm-proto-11-logo2000` ("Title logo: keep the 2000 banner?"): "this is extremely
old and duplicate, which makes me worried we're doing duplicate outdated work". A minute later, on `ogm-proto-10-ngadjust`:
"again duplicate and outdated".

Scope: every open ticket and PR in core (its-everdred/open-game-maker: 153 issues, 23 PRs) and games
(its-everdred/open-games: 82 issues, 10 PRs). Each one was checked against:
- closed tickets on the same subject;
- Kevin's picks (`picks-live/picks/*.json`, `proto/kevin-answers.json`);
- the prototype map and its Archive page (`docs/design/ux-canvas/prototype-map.md`, PR #3036);
- current main.

The build queues were frozen, so nothing was queued.

## What was closed

Each was closed with a one-line reason and links. Every PR was closed in the same step as its ticket.

**Core tickets (14):**
- **Already decided:**
  - #3047: title "2000" banner and orb. Settled by #1788 and #1789, the Main parity approval, and the 12-15 pick.
  - #3048: play sticks. Settled by #1542 and the PlayView parity approval of 12-12.
  - #3043 was already closed when the 12-15 pick was relayed.
- **Superseded or duplicate:**
  - #1525: superseded by Editor v2. The catalogue drawer is #3016 and the Sound slots are #3018. Animation swap moved to #3017.
  - #2936: duplicate of Editor v2 E8 (#3020). Packaging on publish moved there.
- **Done:**
  - #1663: the design pass 2 artboards are on main.
  - #2897: PR #2915 merged.
  - #3011: PR #3024 merged.
- **Superseded by #2933** (Miyoo direction A: handhelds run the full OGM web app):
  - #2830, with PR #2858;
  - #2833, with PR #2864;
  - #2834, #2679, #2681 and #2715 (their acceptance moved to #2933);
  - #2713, with PR #2807 (its `main.mini.ts` template).

**Core PRs, 4 in total:** #2858, #2864 and #2807 (listed above), plus #2531, a draft built against the archived Editor and
Play/Edit-test boards. Its ticket #2521 was rescoped instead.

**Games tickets (11):**
- **The cancelled Blobs Miyoo build** (Kevin's pick dec_3a260289b6e2080b, 12-14): #1831, #1833, #1834 (with PR #1898,
  whose own body said "Cancelled: close unmerged"), #1835, #1836, #1837, #1838 and #1839. The two-browser proof stays in
  #1528.
- **RestoreBound:** #1845, the mini-subset port.
- **Duplicates:**
  - #1529, the Blobs trailer, duplicates #1614: Kevin's newer spec, with his hold on recording.
  - #1532, the Goblin Cellar trailer, duplicates #1669: his 12-10 direction. Its gate was copied over.

**Games PRs (4):**
- #1898 (above).
- #1591: its ticket #1577 closed 12-09, and main vendored a newer core.
- #1116: ticket #972 closed; controls now belong to the host layer (#1394).
- #298: ticket #291 was cancelled; Blobs moved to the anime-battle look.

**Review cards (9):** `ogm-proto-1` to `-9` re-asked questions that were already settled:
- Editor v2 (#2871);
- the one asset browser (#2538);
- chat A (`pack-design-ogm-glass-editor-chat`);
- settings (#2583 w3/w4);
- export from the game cog (#2664);
- #2967, #2974 and #2949, already `design:approved`;
- archiving the prod stills, which is housekeeping.

The review builder now holds all nine, and the page went from 11 cards to 0. The relay republishes the Review tab on its
next rebuild. Their canvas fixes are listed on #3034.

## What was rescoped

Each body opens with a "Scope update (stale-work audit 12-15)" block.

**Core:**
- **#3040 Settings:** the prod layout stays (#2583). Add only the missing rows.
- **#3037 Game settings:** settled by Kevin on 12-12 (export from the cog), so the "card the pick" step is gone.
- **#3042 New Game Look:** no AI-generated toggle (#1717).
- **#2934:** Adjust is the one asset browser, not NgAdjust.
- **#2844:** CatHome is archived.
- **#2521:** its design is now the Editor v2 boards.
- **#2682:** its dead blockers #2638 and #2640 are dropped.
- **#1476:** part 1 was done by #2422; parts 2–3 remain.
- **#2710, #2712, #2714:** the Mini-subset parts are dropped, per #2933.

**Games:**
- **#687:** only item 3 remains (versus score stuck at 0). Items 1–2 were done in #1514 and #710. Items 4–5 describe the look
  retired on 12-01.

## Noted, not changed

**Dusk Helm** (researched, on hold; never closed):
- #1855 and #1085 are labelled `game:blobs` but are Dusk Helm bugs.
- These effects tickets overlap: #889, #1044, #1000, #1107, #1807.
- #878 overlaps #955.
- #890 overlaps core #1203.
- #1010's "Blocked by #1009" line is dead.

**Uncertain, left for an owner:**
- **Core #1223:** the slot:voice-review ticket. Its Done items are on main, but the slot only ends with Kevin's phone
  acceptance.
- **Core #1855:** the mGBA shim is on main (PR #2764). Its "Loki runs on the package" acceptance lives in OG #1358.
- **Core #2961:** its probes should move to the tailnet preview origin, or fold into #2999.
- **IMP-03/04/07/09 (#1380, #1381, #1384, #1386):** these overlap the 12-12 import plan:
  - #1380 overlaps #2705 and #2706;
  - #1381 overlaps #2698;
  - #1384 overlaps #2699;
  - #1386 overlaps #2700.
- **Core #2703** (the Emscripten import shim) was closed as part of the Miyoo stack, but it is an import shim. Confirm that
  was intended.
- **Epic #1428:** its "Blocked by #1411" line is dead.
- **OG #1840:** the Loki ROM export; possibly direction A.
- **OG #1777:** shipped in PR #1891; only its review card is owed.
- **OG #1501–#1505:** the bake-off arms wait on #2061.

## Why it happened

1. **The 12-14 parity pass asked instead of checking.**
   - The Executor's canvas-vs-prod pass treated every board difference as an open question for Kevin.
   - It never searched closed tickets or his parity approvals, so it filed "Kevin's pick" tickets (#3040, #3043, #3047,
     #3048) and 11 proto cards for questions he had already answered.
   - The canvas Main board still carried the pre-#1788 logo, so stale art was the reference.
2. **Old or archived boards served as the `Design:` source.**
   - `executor/file-ticket.sh` stamped every core UI ticket with the retired glass canvas (2R9v9): 26 tickets.
   - Bodies named boards that are now archived (CatHome, EditorPicks, NgAdjust, Editor).
3. **Direction changes were not swept through the feature.**
   - #2933 (Miyoo direction A) closed about 30 siblings but missed 8 Blobs mini tickets, 3 save-QR tickets with 2 PRs,
     3 acceptance tickets and the mini template.
   - Re-filed trailers (#1614, #1669) left the older tickets open, and one was still in rework against Kevin's hold.
4. **Orphan PRs.** Tickets closed while their PRs stayed open (#1591, #1116, #298). #1898's body said "close unmerged",
   but nobody did.
5. **Workers had no relevance re-check on pickup.** Before 12-15 the prompt went straight to building.

## Guards

| Cause | Guard | Status |
|---|---|---|
| 1 | `review-all-build.py` `stale_extra()` holds an Executor card (STALE-CARD, `stale-cards.txt`) when its media is an archived board, when it has no ticket and no `prior_check`, or when it cites a ticket that is closed or design:approved | live (scratchpad builder) |
| 1 | Rule "Never re-ask a decided question" in `.claude/agents/review-relay.md` and the gm skill | committed |
| 2, 3 | `executor/file-ticket.sh` searches open and closed tickets on the title words before filing. It refuses an open near-duplicate (exit 4, `FILE_TICKET_ALLOW_DUP=1` overrides) and appends closed matches as "Prior work (searched at filing)". The default `Design:` line now points at the full-UX canvas and says never to use an archived board | live (executor dir) |
| 2, 3, 4 | `scripts/meta/stale-work-check.py`, run by `host-pipeline-health.sh` (the hourly health audit), prints `STALE-WORK` lines for ARCHIVED-DESIGN, ORPHAN-PR, DEAD-BLOCKER and DUP-TITLE (numbered series excluded) | committed and live |
| 5 | "Step 0" relevance re-check in both workers' `.aiur/prompt.md`: fetch main, search closed and merged work, compare `Design:` with the Archive page, close with evidence if done or superseded | live since 12-15; the files are local, not on main |

**Proposed, not built:**
- **A direction-change sweep.** When a ticket supersedes a direction, list its aiur feature's open tickets and PRs, and close
  or rescope them in the same step. This could be a `gm work supersede <ticket>` command once `gm work search` exists.
- **Prior checks in the parity script.** The canvas parity script should check picks and closed tickets itself before
  writing a "Kevin's pick" line.
