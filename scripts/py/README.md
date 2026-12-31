# Python workers

Long-running product code is TypeScript. Existing tested Python tools live here when their model or host dependencies make a port impractical.

Each worker owns a directory and a pinned `requirements.txt`. `workers.json` is the machine-readable contract for worker locations, virtual environments, test runners, and CI eligibility. Maps deliberately share the audio environment because they use the same model stack.

Run workers with their declared interpreter and isolated mode:

```sh
scripts/py/audio/.venv/bin/python -I scripts/py/audio/analyze.py --help
scripts/py/audio/.venv/bin/python -I scripts/py/maps/tag_maps.py --help
scripts/py/audio/.venv/bin/python -I scripts/py/maps/vtt_library.py --help     # VTT map drops: facts, previews and records, read in place
scripts/py/audio/.venv/bin/python -I scripts/py/maps/vtt_tag_arms.py --help    # tagging bake-off arms (clip, florence, qwen)
scripts/py/audio/.venv/bin/python -I scripts/py/maps/vtt_tag_batch.py --help   # private VTT tagging with resumable checkpoints
scripts/py/drive-sync/.venv/bin/python -I scripts/py/drive-sync/drive_sync.py status
```

The old `scripts/audio`, `scripts/maps`, and `scripts/drive-sync` paths are compatibility symlinks for frozen prototypes and existing skills. New callers use `scripts/py` paths.

## VTT inspiration maps

The Maps intake worker measures the images inside the downloaded zips and VTT files without unpacking them, then runs `vtt_tag_batch.py` with local Qwen3-VL-2B-Instruct.
Each layout gets one look and one validated checkpoint, kept under the picture's own hash and shared by all variations
of that layout; the words in a variation's name (night, winter, desert) are added by code. Every variation gets
its own private card; `gm maps index` projects those cards into `gm maps search`. Complete tag records are reused only
when the exact source image, preview hash and tagger version still match. Unknown fields carry an explicit empty reason.
If Qwen retries are exhausted, CLIP is available as a labelled fallback and the batch exits nonzero to request another
Qwen attempt. The normal intake worker rebuilds the search index even when some looks need another attempt.

For a manual backfill, use the host's heavy-job wrapper for these three commands, in order. On a GPU host where the
local model and CUDA are installed, run with the game guard and add `--device cuda` to the batch command. If the library is not on that machine, `vtt_tag_batch.py --jobs` lists the open
pictures, `vtt_tag_jobs.py run` answers them there, and `vtt_tag_batch.py --answers` imports the answers.

```sh
scripts/py/audio/.venv/bin/python -I scripts/py/maps/vtt_library.py scan --workers 4
scripts/py/audio/.venv/bin/python -I scripts/py/maps/vtt_library.py build
scripts/py/audio/.venv/bin/python -I scripts/py/maps/vtt_tag_batch.py
gm maps index
```

While a large drop is still arriving, `vtt_rounds.py --expect <files in Drive> -- <command that refreshes the manifest>`
measures it round after round. It stops with exit 1 and the reason when that command fails, or when a round measures
nothing new while files are still open.

`vtt_grid.py` decides each picture's grid (columns, rows, pixels per square) and says whether it comes from the VTT export,
the file name or the picture itself. A picture that ends inside a square counts its whole squares and has `cut_off`. `vtt_game_maps.py [--first | --select layout/variation,...] [--out DIR]` then makes copies of at most 2048 px as the private
pack `battle-maps`, if the map collection's own rights allow in-game use. Run `gm packs index` afterwards.
A copy from a VTT export brings walls, doors and lights in squares (`<variation>.board.json`), unless `vtt_wall_fit.py` finds
that they do not lie on the picture.

Set `OGM_ASSETS_ROOT` to a private staging library when testing. Use `--select map-id:variation-id,...` to reproduce
specific bake-off source images and `--no-fallback` when only validated Qwen tags are acceptable. No model weights or
map bytes are fetched during tagging, and these unlicensed inspiration maps keep private, local-only vision rights.

## Game-audio preparation (music packs)

`scripts/py/audio/prepare_game_audio.py` turns one owned music pack into game-ready files with only `ffmpeg` and the standard library: a card per track (duration, measured signal, mood and likely-use suggestions, loop suitability and points), an OGG and an MP3 rendition, one 20-second preview per use group (village, travel, forest, cave, dungeon, combat, boss, victory), and a browsable `README.md`.

```sh
python3 -I scripts/py/audio/prepare_game_audio.py --pack assets-local/packs/<pack>
python3 -I scripts/py/audio/prepare_game_audio.py --pack assets-local/packs/<pack> --validate-only
python3 -I scripts/py/audio/prepare_game_audio.py --processed <folder> --validate-only
```

Output lands in `<pack>/<version>/processed` unless `--output` stages it elsewhere. Mood, likely use, and loop points are suggestions until someone listens: correct them in `processed/curation.json` (set `"auditioned": true` when a track has been heard) and rerun; the run keeps edited values and refreshes everything else. Nothing is uploaded and nothing is spent.

## Carding a library pack (music and sound effects)

`analyze.py` then `build_audio_cards.py` turn a whole pack family into C3 cards. The order is the point: **names first,
then measurements, then the model** (`docs/research/asset-searchability-2026-11-05.md` §5), because a filename and its
folder are free and a CLAP pass is the slowest step in the run.

1. `analyze.py` writes one sidecar per file: name tags (`names_for`), measurements, a CLAP embedding, a waveform and a
   two-second OGG clip. It skips a file whose sidecar already matches its sha256. A file whose worker crashes or runs
   past `--timeout` seconds (default 1800) is reported as `fail` and the run carries on; any fail exits non-zero.
2. `build_audio_cards.py` scores labels against those embeddings and writes the cards.
3. `card_coverage.py` reports what the run actually produced, per pack and per field.

```sh
# price the run before starting it: the summary prints secs/file and the hours still to go
scripts/py/audio/.venv/bin/python -I scripts/py/audio/analyze.py --only 'pixabay-music-*' --limit 20
# then the real passes, one family at a time
scripts/py/audio/.venv/bin/python -I scripts/py/audio/analyze.py --only 'pixabay-music-*' --workers 4
scripts/py/audio/.venv/bin/python -I scripts/py/audio/build_audio_cards.py
python3 -I scripts/py/audio/card_coverage.py --packs assets-local/packs
```

- **Music or effect** uses known families from `name_tags.is_music`, existing card subkinds and pack hints. Music is
  measured for key, tempo, meter, sections, energy and loopability when the file supports them; internal loop points are
  recorded when found. Effects skip the music-specific measurements.
- **Name tags** (`name_tags.py`, standard library only): a UCS CatID becomes `audio.ucs_cat_id` and the subkind, a
  filename minus its variation number becomes `audio.variation_group` when a set really has siblings, and the category
  and descriptive words become `describe.keywords`. A name beats the model wherever it has something to say.
- **Coverage** (`card_coverage.py`, standard library plus the built card validator for index checks) prints one row per
  pack and a totals row for music and effects. `--min 1` gates music on mood, genre, instruments, energy, loopability,
  duration, preview metadata and keywords; a loop pack also needs either a seamless whole file or valid internal loop
  points. The report does not verify that a preview file exists or that it can be heard; audition it separately.
  `--check-index assets-local/index/cards.index.json` additionally checks freshness, source identity and index coverage,
  reports unclassified audio, and evaluates fields on current indexed music cards with verified sources. Each alternate
  audio file must be explicitly recorded on a card or otherwise classified; the analyzer selects one encoding per stem,
  so verify the other files before recording them as companions or separate cards. Without it the field report includes the
  local card inventory. Run `pnpm --filter @ogm/contracts build` first. Without either flag it only reports.
- **Search against taste** (`music_search_metrics.py`, standard library): reads `catalog-search.sqlite` and the labels in
  `docs/research/music-taste.json`, and reports music tag coverage, the matches for one `game_fit` brief, and where each
  liked or disliked track ranks. `python3 -I scripts/py/audio/music_search_metrics.py --fit dungeon`. The brief sorts a
  track carrying an instrument heard only on his disliked tracks after every other match; `held_out` repeats the count
  with each label's own instruments left out.
- **Music the model may not hear** (`name_music_tags.py`, standard library): packs without `vision-input` use (Humble
  Audio's publishers forbid AI use) never get CLAP tags, so this fills moods, genre, game_fit and instruments on their
  `measured` music cards from the track path and pack title (`Theme08 Nocturnal Vibes Dark Ambient` gives dark,
  ambient). Model-tagged, reviewed and locked cards are left alone. Run `--dry-run` first, then
  `python3 -I scripts/py/audio/name_music_tags.py --only 'humble-*'` and `gm packs index`.
- **Private previews for old cards** (`privatize_previews.py`, standard library): cards built before the private-preview
  rule kept clip and waveform keys under `previews/` for private-audience sources. It copies each such file to
  `private/previews/<same path>` and rewrites the card and sidecar keys, reviewed and locked cards included, rights
  untouched. Dry run first, then `--apply`, then `gm packs index`:
  `python3 -I scripts/py/audio/privatize_previews.py --root assets-local --only 'leartes-*' --manifest <file>`. The public
  copies stay until someone authorises deleting the files listed in the manifest.
- **Pixabay without the model** (`pixabay_cards.py`, standard library plus ffmpeg): one `measured` card per track from
  the `<uploader>-<song>-<id>` file name, the playlist folder and ffprobe, so `kind=music` search finds a song before
  any CLAP pass. Run `python3 -I scripts/py/audio/pixabay_cards.py` after `pnpm --filter @ogm/contracts build` (it validates
  every card before writing); it never touches a track that already has a card,
  and `build_audio_cards.py` later replaces these cards under the same ids.
- **Clips for music the model may not hear** (`music_clips.py`, standard library plus ffmpeg): analyze.py cuts clips only
  where CLAP may run, so Pixabay and Humble music cards had none. This cuts the loudest 10 seconds (ffmpeg momentary
  loudness) into the rights-derived bucket and sets `previews.clip`; cards with a clip, reviewed and locked cards are left
  alone. `python3 -I scripts/py/audio/music_clips.py --only pixabay-music-curated --dry-run`, then without `--dry-run`
  (validates every card first; needs `pnpm --filter @ogm/contracts build`), then `gm packs index`.
- **Re-runs** skip a file whose sidecar still matches its sha256. When only its previews or pack hints are stale (a music
  sidecar written before music clips existed, for example), the stored measures and embeddings are kept and only the
  waveform, clip and tile are cut again (`backfill` in the summary, seconds a file instead of minutes).
  `analyze.py --refresh` redoes everything, which is how a new measured field (the name tags, for example) reaches files
  that were carded before it existed. Run it with `--only` so a refresh stays inside one family.

From the repository root:

- `make test` and `make test-py` run the dependency-free drive-sync suite and compile every worker.
- `make test-py-models` runs the audio and maps suites in the audio environment and fails with setup instructions when that environment is absent.
- `make venv-audio` and `make venv-drive-sync` create the two declared environments.
- `make check-workers` verifies every worker directory and requirements file from `workers.json` exists and that each `python` sits under its `venv`.
