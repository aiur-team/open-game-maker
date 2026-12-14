import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) => readFileSync(`${ROOT}/${path}`, 'utf8').replace(/\s+/g, ' ');

it('redirects the mapped verify skill and keeps the three mapped files below the preload budget', () => {
  const mapped = [
    '.claude/skills/gm-design-loop/SKILL.md',
    '.claude/skills/gm-assets/SKILL.md',
    '.claude/skills/gm-verify/SKILL.md',
  ];
  expect(read(mapped[2]!)).toContain('skills/gm-verify/SKILL.md');
  expect(mapped.reduce((bytes, path) => bytes + readFileSync(`${ROOT}/${path}`).length, 0)).toBeLessThanOrEqual(32768);
  expect(read('skills/gm-verify/SKILL.md')).toContain('open every reference separately');
  expect(read('skills/gm-verify/SKILL.md')).toContain(
    'Preserve explicitly requested changes and functional requirements',
  );
});

/* Kevin, #885: a multi-screen mock round bundled title, mode and character screens into each of A–E; he picks per screen. */
it('asks one option set per screen in a multi-screen mock round', () => {
  /* The rule lives once, in the review contract every game ticket loads; the loop only points at it. */
  expect(read('.claude/skills/gm-design-loop/SKILL.md')).toContain('one option set per screen');
  const review = read('skills/gm-design-review/SKILL.md');
  expect(review).toContain('One question per screen');
  expect(review).toContain('gives each its own option set');
  expect(review).toContain('options rendered in the real game');
  expect(review).not.toContain('Post one round and one question,');
});

it('delivers about ten in-engine prototype variations while the recommendation proceeds', () => {
  const prototype = read('skills/gm-design-prototype/SKILL.md');
  expect(prototype).toContain('about ten variations of the approved mock in one round');
  expect(prototype).toContain('beside the approved mock');
  expect(prototype).toContain('web-design skills mapped to the visual lane (Impeccable)');
  expect(read('skills/gm-design-review/SKILL.md')).toContain('build the recommendation, ship it as provisional');
  const ladder = read('skills/gm-new-game/references/prototype-ladder.md');
  expect(ladder).toContain('What each `phase:prototype` round delivers is in `gm-design-prototype`');
});

it('requires a published build before gameplay decisions reach review', () => {
  expect(read('skills/gm-design-loop/SKILL.md')).toContain(
    'Gameplay, rules, feel and controls reviews need a published play link: build the recommendation first and raise the review once it is playable.',
  );
});

it('caps mockups at three options while voice samples stay at about ten', () => {
  /* Kevin 2026-12-09 (#2258): ten mockups wasted tokens, "3 max for mockups"; cheap picks such as voices keep about ten
     (review-option-count). The mock step owns the count; voice samples live once, in gm-voiceover (2026-12-02). */
  expect(read('skills/gm-design-mock/SKILL.md')).toContain('Make at most three options per screen');
  expect(read('skills/gm-image-mock/references/art-brief.md')).toContain('At most three options per screen');
  expect(read('skills/gm-voiceover/SKILL.md')).toContain('Offer about ten voices per character choice');
});

it('includes provenance for every option in both scope-choice commands', () => {
  /* The bounded choice moved from gm-scope-options to the New Game entry skill (2026-12-08). */
  const scope = read('skills/gm-new-game/SKILL.md');
  expect(scope).toContain('offer about ten clearly different takes');
  for (const id of 'abcdefgh')
    expect(scope.match(new RegExp(`--provenance ${id}=@provenance/${id}\\.json`, 'g'))).toHaveLength(2);
});

/* The Blobs trailer came out High at level 6.2 and never played on the creator's phone. */
it('states the phone-safe H.264 profile and level for every MP4 sent to the creator', () => {
  expect(read('skills/gm-verify/SKILL.md')).toContain('-profile:v main -level:v 4.1 -r <fps>');
});
