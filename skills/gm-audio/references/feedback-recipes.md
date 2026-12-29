# Feedback cue recipes

Named techniques with numbers, written against `@gm/sdk/audio`. Levels and duck values come from
[mix-levels.md](mix-levels.md). The gameplay half of each effect (hitstop frames, shake, flashes, knockback, input
buffering) belongs to `gm-game-feel` and `gm-combat`; here sound only lines up with it.

## Shared helpers (put them in the audio director)

```ts
const lastAt = new Map<string, number>();   // cue id -> game clock ms of last start
const lastPick = new Map<string, number>(); // pool id -> last index
function ready(cue: string, nowMs: number, gapMs = 50): boolean {
  // nowMs from the game's frame clock (ticks), not Date.now or the audio clock, so tests and trailer capture agree
  if (nowMs - (lastAt.get(cue) ?? -Infinity) < gapMs) return false; // retrigger cooldown: no phasing or pile-ups
  lastAt.set(cue, nowMs);
  return true;
}
function pick(pool: string, ids: string[], random: () => number): string {
  let i = Math.floor(random() * ids.length);
  if (ids.length > 1 && i === lastPick.get(pool)) i = (i + 1) % ids.length; // never the same sample twice
  lastPick.set(pool, i);
  return ids[i]!;
}
const ducks = new Map<string, number>(); // reason -> target gain factor
function duck(reason: string, factor: number | null, ms: number) {
  if (factor === null) ducks.delete(reason); else ducks.set(reason, factor);
  const target = MUSIC_GAIN * Math.min(1, ...ducks.values());
  audio.buses.music.gain.setTargetAtTime(target, audio.context.currentTime, Math.max(ms, 1) / 4000);
}
```

Use the presentation RNG for `random`, never the simulation's. Count live instances per cue too (keep the
`AudioHandle`s; at most 3–4, stop the oldest).

`PlayOptions.pitch` defaults to 0.06 (random ±6%) and the second ZzFX value defaults to 0.05: pass `pitch: 0` (or a 0
randomness value) wherever pitch carries meaning, such as ladder notes and voice.

## Warm cues before they matter

A sample decodes on its first `play()`, so the first heavy hit of a run can land late. After unlock (the title or
loading screen), play each combat cue once at `vol: 0`, a few per frame, so they are decoded before play starts. This
is the audio part of "warm the caches on the title screen across frames"; shader and texture warming are the
rendering ticket's.

## Two-layer hit (low punch + high crisp)

Monster Hunter, Sekiro and most action games build an impact from layers that each do one job:

| Layer | Content | Length | Job |
|---|---|---|---|
| High crisp (transient) | crack, slap, metal tick; energy 2–8 kHz | < 50 ms | says *when* and *what* hit; carries on phone speakers |
| Low punch (body) | thump, body blow; fundamental 60–200 Hz **with harmonics to 700 Hz** | 100–250 ms | says *how hard*; pure sub is silent on a phone |
| Sweetener (heavy / finisher only) | debris, ring-out, whoosh tail, crowd | 300–800 ms | says *it mattered* |

- Light hit: high + a quiet body (vol 0.5). Heavy: high + full body + music dip. Finisher: all three plus a stinger
  or the tier-up cue.
- Start every layer in the same call on the **contact frame**, so their transients align; a 5–10 ms offset audibly
  smears the punch. Do not wait for hitstop to end: the body rings through the freeze (light 2 frames ≈ 33 ms, heavy
  6 frames ≈ 100 ms at 60 fps), which is what sells it.
- Pools of 3–5 per layer, `pitch: 0.05`; choose the high and low layer independently so combinations multiply.
- Damage to the player uses a different family (duller, lower) from damage dealt, so the ear knows who got hit.

```ts
function onHit(e: { heavy: boolean; finisher: boolean; ms: number }) {
  if (!ready('hit', e.ms)) return;
  audio.play(pick('hit.high', HIT_HIGH, rnd), { vol: 0.9, pitch: 0.05 });
  audio.play(pick('hit.low', HIT_LOW, rnd), { vol: e.heavy ? 1 : 0.5, pitch: 0.03 });
  if (e.finisher) audio.play(pick('hit.sweet', HIT_SWEET, rnd), { vol: 0.7 });
  if (e.heavy) { duck('heavy', 0.7, 30); release('heavy', 300); } // release(): clear the reason later on the game clock
}
```

ZzFX stand-ins when no pack sample fits: `hitLow` and `hitHigh` in [zzfx-presets.md](zzfx-presets.md).

## Dip the music before a heavy attack

Dip the music bus to × 0.7 (-3 dB) in 30 ms when a heavy attack's wind-up (telegraph) starts, so the hit lands in a
hole; restore over 250–400 ms after contact. "Half a beat before" is 250 ms at 120 bpm, which matches typical 200–400 ms
wind-ups. With wind-ups under 100 ms, dip on the contact frame instead. Needs a wind-up event from the gameplay code.

## Low-pass when the player is hit

AAA games low-pass the music to ~600–1000 Hz for 400–800 ms when the player takes a big hit, so the world goes muffled.
Use the SDK's filter and play a dull low thud with the hurt sound:

```ts
audio.musicBus.lowPass(800, 0.005); // the second value is a time constant in seconds: about 20 ms to get there
// 400–800 ms later on the game clock, open it again over about 500 ms:
audio.musicBus.lowPass(22_050, 0.125);
```

A trailer's mix leaves the filter out, a handheld build ignores it and the iOS relay does not carry it, so the thud has
to work alone; judge the filter in the running game. Do not build your own filter graph around the bus.

## Pitch ladder for combos and pickups

Rising notes per consecutive pickup or hit (Peggle's peg hits climb a scale per shot; Vampire Survivors' gems climb as
you vacuum them). Rules:

- Step along a scale, not raw semitones: major pentatonic `[0, 2, 4, 7, 9]` never clashes with the music. If the
  track's card has `key` with `key_strength` above 0.5, root the ladder on that key.
- `rate = 2 ** (semitones / 12)` (one semitone is +5.95 %, not 3.5 %); cap at one octave (rate 2.0). Past the cap, hold the top note and add a sparkle
  layer; above rate 2 samples sound chipmunked.
- Reset to the bottom after about 1 s without a pickup (0.5 s for fast arcade chains, 1.5 s for slow ones), or at
  the start of each turn or shot.
- `pitch: 0` on ladder notes; vary volume instead (±1 dB).

```ts
const PENTA = [0, 2, 4, 7, 9, 12];
const ladderRate = (step: number) => 2 ** (PENTA[Math.min(step, PENTA.length - 1)]! / 12);
audio.play('sfx.pickup.gem', { vol: 0.5, rate: ladderRate(step), pitch: 0 });
```

## Combo tiers and drum layers

At combo tiers (for example 10, 25, 50), add intensity in three ways, each at most once per tier change:

1. Tier up: one stinger or rising whoosh (sfx bus), and the ladder sparkle.
2. Tier 2+: a percussion one-shot layered on every hit (kick or snare, vol 0.4), quantised to the next 16th note of
   the music when its card has `tempo_bpm`.
3. Tier 3+: switch to the combat-high music state at the next bar ([music.md](music.md)).

Drop a tier only after 2–3 s below its threshold (hysteresis), or the music flaps.

## Waves, breathers and upgrades

Tension and release in waves (Vampire Survivors, Hades): wave start gets a drum fill or horn stinger; the clear gets a
victory stinger, then the calm state track at the next bar and the ambience back up for the breather. Upgrade and pickup
sounds are short (100–300 ms) and never pause or mute gameplay sound: no full-screen fanfare that steals control.

## Low health

At ≤ 30% health start a heartbeat (sfx bus, vol 0.6) at 60–70 bpm; at ≤ 10% raise it to 100–110 bpm. Duck the music to
× 0.5 while it plays. Stop it with a 200 ms fade on heal. The desaturation is the visual ticket's.

## Stingers

Short musical cues (1–4 s) for win, lose, level up, boss appear, secret found. Prefer the track's own `cuts` with
`role: stinger` (same key and instruments) or a jingle pack (`gm assets search jingle --kind audio`). Play on the sfx
bus, duck the bed by 6 dB for the stinger's length, and allow at most one every 3 s.

## UI

One pack family for all UI. Under 80 ms, energy 1–4 kHz, no low end. Confirm rises, back falls, error is lower and
double-pulsed. One sound per tap; hover sounds only on desktop.

## Footsteps and movement

Trigger on the animation's contact frames, not a timer. 4–6 sample pool per surface, `pitch: 0.05`, vol 0.25–0.35.
Landing from a jump plays a heavier step plus a quiet body thump scaled by fall speed.

## Ambience

A bed loop (10–30 s, `loopable` card or `loop_points`) on the amb bus, plus random one-shots on a presentation timer:
torch crackle every 0.8–3 s (vol 0.2–0.4, `pitch: 0.1`, 4–6 samples), birds or drips every 3–8 s. Scale a positional
source's volume by distance (`vol = (1 - d / radius) ** 2`, silent beyond the radius) and place it with
`pan` (-1 left to 1 right) in the options of `GmAudio.play()`. Trailer capture and the iOS relay play it centred, so
never let the side alone carry information.

Sources: [Peggle 2 adaptive music](https://www.audiogang.org/peggle-2-storytelling-through-adaptive-music/),
[Peggle Blast peg hits](https://www.audiogang.org/peggle-blast-peg-hits-and-the-music-system/),
[layered gun design](https://www.liortega.com/post/first-person-shooter-gun-sound-design),
[Wwise HDR mixing](https://audiokinetic.com/en/blog/wwise-hdr-overview-and-best-practices-for-game-mixing).
