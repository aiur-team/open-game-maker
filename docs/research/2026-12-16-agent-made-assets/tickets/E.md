# Capture audio and hand-built asset provenance

Core · P2 · Complexity 2 · Audio producers and hand-built intake

## Outcome

Voice clips, generated and procedural audio files, and hand-built game media reach the shared intake writer with the same receipt quality as sprites. Runtime-only authored generators retain their committed source as evidence.

## Implementation

- Own the receipt handoff in `skills/gm-audio` and `skills/gm-voiceover` and the existing tool called by each changed skill. Emit exact audio output hashes, provider/model when used, opaque script or prompt receipt, voice/sample/source identity and rights evidence. Reuse existing audio analyses and distinguish generated, recorded, imported and deterministic synthesis.
- Document a hand-built adoption procedure using the shared `gm assets register` receipt. Record the programme or source project, inputs and model involvement. Treat an exported sprite or rendered WAV as an asset. Record a runtime-only procedure at its code source unless it actually reads a shipped media input.

## Worked example and acceptance

A mock voice generator produces a WAV format with a provider/model, text receipt reference and asset digest. The AI-generated metadata is retained across encode and registration. A purely procedural fixture with no model invocation names the script and revision and is eligible as a verified original. A library sample embedded into a hand-assembled clip contributes source rights. Missing voice or source rights keep the output unresolved. Exercise offline generated and procedural fixtures without provider billing or live voice credentials.
