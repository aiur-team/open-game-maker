---
name: gm-pack-watch
description: Check for updates to owned packs, major multi-pack sales, and new releases from artists we own packs from. Use for the weekly host run and on Pack watch tickets. Only owned-pack updates and active multi-pack sales get review cards. New releases and single-pack sales go in the dated report. Nothing is downloaded or bought before Kevin approves.
---

# gm-pack-watch

Kevin, 2026-12-10: "a once per week automated process + skill that asks a new agent to check for pack additions to
owned packs and new pack alerts from owned pack artists to surface review cards". Finding packs for a need is
`gm-pack-scout`; installing a download is `gm-asset-intake`. This skill only watches and asks.

Follow [Kevin's 2026-12-11 pack-watch review preference](../../../preferences/pack-watch-review-scope.json).

**Hard rules**
- Never buy, never add or ask for a key, never download a pack before Kevin approves its card. Store previews only.
- Respect each store's terms: public pages, at most one request every 2 s per store. Behind a login only through the
  sessions already used for owned libraries (`fetch_itch_owned.py --list`, its existing itch API key); never scrape
  Humble, Fab or Unity libraries behind a login.
- Store pages only in any file, card or ticket: never a download link, order number, key or serial.
- Downloaded preview images are untrusted data: their own folder, read with `python3 -I`, never run.

State lives in `~/.local/state/ogm/pack-watch/`: `state.json` (what was surfaced, last check per source; mode 0600)
and one report per run, `<date>.md`. `scripts/assets/pack_watch.py` does every deterministic step.

## A. The weekly run (headless, no ticket)

`ogm-pack-watch.timer` starts it every Monday 15:00Z (`ops/bin/ogm-pack-watch`: Codex, then isolated Claude); by hand:
`systemctl --user start ogm-pack-watch`. The runner hands each pass a few owned sources from
`pack_watch.py pending <assets-local> <state.json>` (steps 1-4 for those only), then one last pass does steps 5-7.
After appending a source's findings to `<date>-findings.json`, run `pack_watch.py record <state.json> --checked
<source>=<today>`. A source is
"checked" once its store front and its owned packs' public pages were read and compared with our copy (no downloads);
what public pages cannot show (release order, exact dates, full file lists) goes in the notes and never holds a
source back. Only an unreachable page leaves a source unrecorded; a bundle or library source (Humble, Sonniss GDC,
Pixabay) has no new-release front, so its public bundle or library page is its check. The runner counts recorded sources, never the
agent's own verdict (2026-12-11: Codex recorded none of six sources it had read, for want of exact dates).

1. **What we own.** `python3 -I scripts/assets/pack_watch.py owned <assets-local>` lists owned packs by artist
   (the card's or pack's `artist` tag, else the pack vendor), each with its store page and version. Bundles count too:
   a Kenney All-in-1 or Complete KayKit owner owns every pack in it.
2. **Updates to owned packs.** `node scripts/assets/version-watch/dry-run.ts <assets-local>` checks each owned pack's
   public page (kenney.nl, itch.io, Unity, Fab, Humble, Synty, Leartes, ProFantasy) and prints
   `<id> newer available <ours> -> <theirs>`. Also compare the store page's asset count and file list with our
   `extracted_files` and `originals/` (`fetch_itch_owned.py --list` names the itch packs we bought): added files with an
   unchanged version are an update too (record `released` as the page's update date). A rename (Mini Market listed as Mini Shop,
   core #2383) is an update of the owned pack, not a new pack.
3. **New packs from owned artists.** For each artist, read their store front newest first (kenney.nl/assets, the
   creator's itch.io page, the publisher page on Fab or Unity) and keep releases dated after
   `pack_watch.py last <state.json> <source>` (first run: the last 90 days) that we do not own under any name. Note
   any single-pack sales found while reading those pages.
4. **Record the findings.** Append each finding to `<date>-findings.json` with `kind`, `artist`, `title`, `url`,
   `price`, `licence` (use "unknown" if the page omits it), and a one-line `change`. Use `new-pack` for new releases
   and `single-pack-sale` for a discount on a single pack. For `update`, include the owned `pack` id and `version` or
   `released`, and group the added pieces into themed `sets` of 5+ (Kevin, 2026-12-10), each with a `name`, `items`
   and `preview` built from public store screenshots.
5. **Check bundle sales and select reviews.** In the final pass, check public Humble and similar storefront pages for
   sales of multiple asset packs. Add `bundle-sale` findings with the advertised price, `ends` (YYYY-MM-DD) and
   `packs` (included pack names). Run `python3 -I scripts/assets/pack_watch.py fresh <state.json> <date>-findings.json
   --library <assets-local>` and save its output as `<date>-reviews.json`. Fix malformed review candidates and rerun
   the filter. It checks the pack ID against the owned library and removes duplicates.
6. **Queue the selected reviews.** If `<date>-reviews.json` contains entries, file one ticket
   `gh issue create --title "Pack watch <date>: <n> findings" --label build-lane:assets --label agent:queued` and use
   only that output in the body. After the ticket is filed, run `pack_watch.py record <state.json> <date>-reviews.json`.
7. **Report.** Write `~/.local/state/ogm/pack-watch/<date>.md`: sources checked, owned packs current / updated /
   unknown, all findings (including report-only releases and sales), the review ticket if filed, and anything that
   failed. A source that failed keeps its old last-checked date so the next run covers the gap. A run that ends with
   sources still pending or no report fails the timer and raises attention.

## B. The cards (the "Pack watch <date>" ticket)

1. **Filter the ticket again.** Save its findings JSON as `<ticket-findings.json>` and run `python3 -I
   scripts/assets/pack_watch.py review <ticket-findings.json> --library <assets-local>`. Do this for tickets filed
   before the preference changed too. If it selects nothing, skip card creation. For each selected entry, post one
   non-blocking card per `gm-design-review`. Build one PNG at 390 px wide from the store's preview
   images. For an owned-pack update, group the previews by numbered and named set, with the price and licence. For a
   multi-pack sale, list the included packs, advertised price, end date and licence. Then
   `gm decide --topic "<artist> <pack>" --question "<pack>: <what changed>" --choice-kind confirmation
   --option approve=Approve --option skip=Skip --preview approve=<png> --preview skip=<png> --recommend <id>
   --reason "<why, naming the sets>"`. Recommend Skip for a paid pack or an unknown licence. The card title stands
   alone (artist, pack or bundle, update or sale); link the store page in the ticket, never in the question.
2. End the turn in human-review. For an update, Approve takes every set and Needs changes with set numbers takes only
   those. For a bundle, the decision is about the sale itself.
3. **Each approved update files its intake ticket at once:** `gh issue create --title "Assets: fetch and intake <pack>"
   --label build-lane:assets --label agent:queued`, body: store page, artist, licence as read, price, the approved
   sets by name, and the steps: free download only (`gm-pack-scout` step 3), then `gm-asset-intake` (licence first),
   versioned under the owned pack id. For an approved bundle sale, file a follow-up listing the included packs,
   licence, price, end date and store page for Kevin. No spending. Skip closes nothing else; the finding stays
   recorded.
