# Worker stills

A worker saves pictures of its work in progress, and the request's Ticket tab shows them under **Visual updates**,
newest first, with the capture time, age and lane (#2955). Aiur is not involved.

## Where a worker saves one

`$OGM_STILLS_DIR`, which is `stills/` in the launcher's own folder for the ticket, beside its run logs:

```text
$OGM_RUN_LOGS_DIR/<kind>-<issue>/
  prepare.log            names the ticket's workspace (…/<owner>/<repo>/<issue>); proves whose folder this is
  run-<stamp>.jsonl      the run logs
  stills/
    20261221T140200Z-trees.png
    20261221T140200Z-trees.json
```

The folder outlives a run, so a later round adds to the same feed.

## What each still needs

Two files with the same name (letters, digits, `-` and `_`, at most 80):

- The picture: `.png`, `.jpg`, `.jpeg` or `.webp`, at most 25 MB.
- `<name>.json`, written **after** the picture:

| Field        | Value                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------- |
| `capturedAt` | When the picture was taken: ISO 8601 with a zone, such as `2026-12-21T14:02:00Z`.             |
| `lane`       | The part of the request it shows, in the creator's words, at most 60 characters: `Tree clusters`. |

```sh
name="$(date -u +%Y%m%dT%H%M%SZ)-trees"
cp shots/play.png "$OGM_STILLS_DIR/$name.png"
jq -n --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg lane 'Tree clusters' \
  '{capturedAt: $at, lane: $lane}' > "$OGM_STILLS_DIR/$name.json"
```

Take the time when you capture, not when you copy an older picture. Never reuse a name: the app copies each still once.

## What the app does with them

- It skips a still with a missing, zoneless or future time, or with no lane. It never uses a file time instead.
- It skips links, both symbolic and hard, so copy the picture; do not `ln` it.
- It shows the newest 40, re-encoded as WebP without the file's metadata.
- Only people who can edit the game see them. Each picture request checks that again.

## Host setup

1. Set `OGM_RUN_LOGS_DIR` in `api.env` to the launcher's state folder, readable by the API. Task chat history uses the
   same setting.
2. For each run, the launcher creates `<kind>-<issue>/stills`, lets the worker write to it, and exports its path as
   `OGM_STILLS_DIR`. A sandboxed worker needs that folder in its writable roots.
