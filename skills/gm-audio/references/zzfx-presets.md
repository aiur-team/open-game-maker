# ZzFX preset starting points

These original presets target the SDK's ZzFX 1.4-compatible parameter order. ZzFX is MIT-licensed; keep the game’s
chosen arrays beside its cue ids and tune them against the full mix.

```json
{
  "confirm": [0.35, 0.01, 880, 0.005, 0.03, 0.05, 0, 1.2],
  "pickup": [0.5, 0.03, 660, 0.01, 0.06, 0.12, 1, 1.4, 90, 0, 420, 0.04],
  "jump": [0.35, 0.02, 260, 0.01, 0.05, 0.08, 1, 1.2, 160],
  "impact": [0.55, 0.05, 110, 0.005, 0.02, 0.12, 3, 1.4, -70, 0, 0, 0, 0, 0.35],
  "explosion": [0.7, 0.08, 75, 0.01, 0.12, 0.4, 4, 1.6, -25, 0, 0, 0, 0, 0.8],
  "powerUp": [0.45, 0.02, 440, 0.01, 0.15, 0.25, 0, 1, 120, 0, 240, 0.08, 0.12],
  "hitLow": [0.75, 0.03, 95, 0, 0.02, 0.18, 1, 2.2, -6, 0, 0, 0, 0, 0.15, 0, 0, 0, 0.8, 0.06, 0, -1400],
  "hitHigh": [0.42, 0.05, 1600, 0, 0.004, 0.04, 4, 1, 0, 0, 0, 0, 0, 0.9, 0, 0, 0, 0.6, 0.02, 0, 1800],
  "heartbeat": [0.6, 0, 70, 0.005, 0.08, 0.2, 1, 2, -3, 0, 0, 0, 0.16, 0, 0, 0, 0, 1, 0.04, 0, -900]
}
```

Parameter positions follow ZzFX: volume, randomness, frequency, attack, sustain, release, shape, shape curve, slide,
delta slide, pitch jump, pitch-jump time, repeat time, noise, modulation, bit crush, delay, sustain volume, decay,
tremolo, filter. Omitted trailing values use SDK defaults. Shape 0 sine, 1 triangle, 2 saw, 3 tan, 4 noise. Filter is
a cutoff in Hz: positive is high-pass, negative is low-pass.

- `hitLow` and `hitHigh` are the two layers of an impact (feedback-recipes.md): a shaped triangle at 95 Hz whose
  harmonics, kept below 1.4 kHz, carry on phone speakers, and a 64 ms high-passed noise crack. Play both in the same
  call. `heartbeat` is a soft double thump (the repeat at 0.16 s); play it every `60 / bpm` seconds.
- Rendered offline at their own volume, the three new presets peak at -2.2, -2.3 and -4.3 dBFS. They were measured,
  not listened to: tune them by ear on the review clip.
- The second value is seeded pitch randomness: keep it 0 for pitch-ladder notes and subtle (≤ 0.05) on repeated cues.
