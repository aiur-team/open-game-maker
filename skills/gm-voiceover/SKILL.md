---
name: gm-voiceover
description: Load for any ticket that adds spoken lines to a game (announcer callouts, character barks, townsfolk, narration, trailer reads) or offers the creator voice options. Owns voice casting samples through the media broker, the sample-before-mint rule, line and cooldown rules, captions, the local Chatterbox draft path and how to verify a voice line.
---

# Game Maker voiceover

The written script is the caption source of truth. Generation supplies audio; transcription supplies draft timestamps
and an intelligibility check, never words. Playback, buses and ducking are `gm-audio`'s.

## Who speaks

Read the game's decision inventory (`gm decisions next`, `docs/<slug>/decisions.json` in open-games) before writing
lines: which characters are voiced, the announcer, and any "no voice" decision (for example townsfolk voiced, the player
character never). A new game's stage 1 offers an announcer (short callouts such as "Nice one!") and character voices
(`gm-new-game` planning, "Always audio from stage 1"). Voices are expressive, never monotone: character or animation
voices, not narrators reading a list.

## Voice samples for creator picks (sample before you mint)

Samples go through the media broker, the same route as image mocks:
`python3 <gm-image-mock>/scripts/request-mock.py --kind voices --out <dir>` lists the voices;
`--kind voice --voice-id <id> --prompt-file <line.txt> --out <dir>` makes one sample (one line, under 300 characters).

- Offer about ten voices per character choice (preference `review-option-count`), each saying the same two lines in
  character, recommendation first.
- Use `--voice-model eleven_v3 --stability 0.0` and emotion tags in the line (`[excited] Nice one!`, `[laughs]`,
  `[shouting]`, `[whispers]`). One line should be the character's calm voice and one its loudest moment.
- Equalise the samples' loudness before posting (ffmpeg `loudnorm=I=-16:TP=-1.5`) so the louder voice does not win.
- Raise one non-blocking pick with audio on every option: `gm decide --audio <id>=<file>` per option. Build the
  recommendation meanwhile; silence is a provisional default, never approval. Record the answer with
  `gm decisions answer`.
- Generate no full set until the creator picks. Then generate every line with the same voice id, model and settings,
  one broker call per line, and keep the broker record beside each file. Store each line with its text and voice
  settings; regenerate it only when its text or voice changes (spec v0.4).
- Mark every generated line AI-generated in its metadata, and register it with `gm assets register` so it reaches the
  lock and the build. Never send private or unconsented reference audio to the broker.
- Write the line's receipt from the final file (after any re-encode or trim) and the broker record beside it:
  `gm assets audio-receipt <line.wav> --voice-record <id>.json --out <r.json>`, then
  `gm assets register <line.wav> --receipt <r.json>`. It keeps provider, model, voice id and AI flag, and refers to the
  line only as `voice-line:<id>`. A local Chatterbox draft uses `--origin generated --provider local --model
  chatterbox-nano --rights <consent ref>`; a line with no voice or consent evidence registers unresolved (draft only).

## Writing lines

- Announcer and barks: 1–4 words, under 1.5 s spoken, capped near 2 s. Four to six variants per trigger so a
  repeat is rare.
- Cooldowns stop chatter: per character about 4 s, per trigger about 8 s; at most
  one line at a time, a new line only interrupts for a higher priority (win, boss, death).
- Only the local player's character speaks aloud in multiplayer by default; others are captions.
- Duck music under every line (`gm-audio`, mix-levels: -6 dB, 150 ms down, 400–600 ms back) for exactly the clip's
  measured length (ffprobe).

## Captions

Captions are on by default; every generated line shows matching on-screen text (spec v0.4; the app's spoken replies: gm-glass). At most 40 characters per line and two lines (Xbox Accessibility Guideline 104), the
speaker named when it changes, timed from the approved script. Use the SDK's `SpokenText` runtime for text plus audio
plus word timings rather than a custom caption clock. Captions are HUD text: their look belongs to the UI ticket.

## Local draft rights and size gate

Use a synthetic built-in reference or a reference whose speaker gave explicit consent for this use. Never imitate a
real person, public figure, or minor without that consent. For local drafts, keep the reference, model cache, generated WAV, and caption
files local; do not publish or upload them. A model download over 5 GB or generation beyond a short test needs Kevin's
approval before it starts.

Use a task-local virtual environment. Before resolving Chatterbox, install CPU-only `torch==2.6.0` and
`torchaudio==2.6.0` from PyTorch's official CPU wheel index. Install the remaining declared dependencies without
replacing those wheels, then install `chatterbox-tts==0.1.7` from source revision with `--no-deps`:
`5de7a54aa4e5e2baadb0182dde554908b48b85c2`; the PyPI wheel carrying the same version predates Nano support. Download
only `ResembleAI/chatterbox-nano` revision `71ccd1d0081b430592cea481f4307e764e07bc64`. Load that snapshot locally with
Nano mode on CPU. Do not silently fall back to Turbo, the original 500M model, or another checkpoint. Keep the
model's watermarking intact.

For caption timing, pin `faster-whisper==1.2.1`, its working media boundary `av==16.0.1`, and
`Systran/faster-whisper-tiny.en` revision
`0d3d19a32d3338f10357c0889762bd8d64bbdeba`. Run it from the downloaded local snapshot with CPU `int8`; do not allow
an unpinned name to fetch a newer model during generation. Newer PyAV 19 removes an argument that faster-whisper
1.2.1 still passes, so leaving `av>=11` unconstrained is not reproducible.

Normalize the consented reference to mono PCM WAV and keep at least six clean seconds because Nano rejects shorter
prompts. Generate one short scripted line, save PCM WAV, then transcribe it locally. Write SRT timings around the
approved script text, using the transcription only to place and check the words.

The worked example uses Chatterbox Nano's bundled synthetic conditionals on CPU to say “Local tools keep every game
voice private.” It writes `assets-local/sets/examples/gm-voiceover/voiceover.wav` and a script-led `captions.srt`. The
reference, output, and model cache remain ignored local evidence.

## Verify a line

- FFprobe: a non-empty audio stream, the expected duration (± 20 %), mono or stereo PCM or MP3 as expected.
- Transcribe locally and compare with the script: reject a different word, a missing word, unexpected speech or a
  clipped start or end. Trim leading silence to under 50 ms so the line lands on its event.
- Peak below -1 dBFS; the build normalises loudness (`gm-audio`, mix-levels).
- Hear it in the game's review clip under music and effects (`gm-audio` verify-and-review): it must stay intelligible
  at the busiest moment.
- Listen when the environment has audible playback; otherwise record listening as a post-deploy check and list sound as
  unchecked. Reject a voice whose permission is unclear.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Audio](../gm-core/references/external-resources.md#audio).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm assets audio-receipt`, `gm assets register`, `gm decide`, `gm decisions answer`, `gm decisions next`.
