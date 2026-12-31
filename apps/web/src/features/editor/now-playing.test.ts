import { expect, it } from 'vitest';

import { afterReport, soundKey } from './now-playing';

const cave = { control: 'music.floors', pick: 't1:example-pack/cave@1' };
const swing = { control: 'sfx.sword', pick: 't1:example-pack/swing@1' };

it('remembers what a build has no file for until the build has played it', () => {
  const first = afterReport(undefined, { music: { ...cave, missing: true }, effects: [{ ...swing, missing: true }] });
  expect(first.missing).toEqual([soundKey(cave), soundKey(swing)]);
  const silent = afterReport(first, { music: null });
  expect(silent).toEqual({ music: null, missing: first.missing });
  expect(afterReport(silent, { music: cave }).missing).toEqual([soundKey(swing)]);
});
