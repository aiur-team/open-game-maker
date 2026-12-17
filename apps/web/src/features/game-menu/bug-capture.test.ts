import { describe, expect, it } from 'vitest';

import { keptCaptures } from './bug-capture';

const captures = [
  { label: 'Now', image: 'data:image/webp;base64,AA' },
  { label: '−5 s', image: 'data:image/webp;base64,AB' },
  { label: '−10 s', image: 'data:image/webp;base64,AC' },
];

describe('keptCaptures', () => {
  // GameScreen files a report against the build its screenshots came from by recognising the captured objects (#3038).
  it('sends the captured array itself when nothing was left out, even with no screenshots', () => {
    expect(keptCaptures(captures, new Set(['Now', '−5 s', '−10 s']))).toBe(captures);
    const none: typeof captures = [];
    expect(keptCaptures(none, new Set())).toBe(none);
  });

  it('keeps the captured screenshots themselves when the player leaves one out', () => {
    const kept = keptCaptures(captures, new Set(['Now', '−5 s']));
    expect(kept).toEqual(captures.slice(0, 2));
    expect(kept[0]).toBe(captures[0]);
    expect(kept[1]).toBe(captures[1]);
  });
});
