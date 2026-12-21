# Hand-built and audio receipts

Every file the game ships that an agent or a person made, in any programme, is an asset: an exported sprite, a
rendered WAV, a trimmed voice line, a mixed clip. Record it with the shared receipt
([provenance receipts](provenance-receipt.md)) from its final bytes, check with `--dry-run`, then register:
`gm assets register <file> --receipt <r.json>`.

## Hand-built media (any programme)

1. Export the final file into the game repo (for example `art/ui/badge.png` from Aseprite or Blender).
2. Write the receipt: `kind: hand-built` when nothing from the library went in, `derivative` for one edited source,
   `composition` for several. `producer` names the programme or the source project (`{ "type": "tool", "name":
   "aseprite", "version": "1.3.11" }`, or the committed script path and its commit). Set `ai_generated` and `model` to
   what was actually involved; `prompt` is `not-applicable` when no model ran.
3. List every library or lock file that went in as an input (`contributing` when its pixels or samples are in the
   output, `reference` when it only guided) with its pin. Unknown inputs: `lineage: unresolved`.

## Audio

`gm assets audio-receipt <file> --origin <origin> --out <r.json>` writes the receipt for one audio file:

| Origin      | Receipt kind  | Needs                                                                  |
| ----------- | ------------- | ---------------------------------------------------------------------- |
| `generated` | `generated`   | `--model` (`--provider`), `--prompt-ref`, `--rights` voice/model terms |
| `synthesis` | `hand-built`  | `--script <committed file> --revision <commit>`; no model              |
| `recorded`  | `hand-built`  | `--rights <performer release>`                                         |
| `imported`  | `derivative`  | `--from <id>=<pin>[=<card member path>]`                               |
| `assembled` | `composition` | one `--from` per library sample in the mix                             |

A broker voice line takes `--voice-record <id>.json` instead of the model flags. A generated or recorded file without
`--rights` registers unresolved: draft play only, publishing refuses it. A sample without its pin does the same.

## Runtime-only generators

A sound or image the game builds at runtime from code (ZzFX numbers, `song.json`, a canvas-drawn texture) ships no
media file, so it has no receipt: its committed source is the evidence. It needs a receipt only when it reads a shipped
media file, which is then the registered input.
