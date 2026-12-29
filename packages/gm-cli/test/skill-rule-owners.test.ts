import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { command as playCheck } from '../src/commands/qa/play-check.js';

const SKILLS = fileURLToPath(new URL('../../../skills/', import.meta.url));
const read = (path: string) => readFileSync(`${SKILLS}${path}`, 'utf8').replace(/\s+/g, ' ');

/* #4684: these twelve rules were told two ways, so a worker's answer depended on which page it opened. Each now has one
   owner page; the other pages link to it. */
describe('check and plan rules with one owner', () => {
  it('A: the look loop decides when a round has stalled', () => {
    expect(read('gm-dream-loop/SKILL.md')).toContain('return to the best checkpoint');
    const gates = read('gm-verify/verification-gates.md');
    expect(gates).not.toContain('fail to beat the best score so far');
    expect(read('gm-verify/close-the-gap.md')).toContain('when to change technique: `gm-dream-loop`');
  });

  it('B: play-check runs in the preview app, never the public one', () => {
    expect(read('gm-qa/references/real-path.md')).toContain('preview app');
    expect(read('gm-qa/references/real-path.md')).not.toContain('production app shell');
    expect(playCheck.summary).not.toContain('production');
  });

  it('C: the whole suite is a game rule; core names its selection', () => {
    expect(read('gm-verify/SKILL.md')).toContain('A core pull request names its selection instead (AGENTS.md)');
  });

  it('D: a missing dependency goes to the Executor and nobody waits', () => {
    const build = read('gm-core/references/build-offline.md');
    expect(build).not.toMatch(/wait for the operator/i);
    expect(build).toContain('under `Executor:` in the workpad');
  });

  it('E: a HUD is role:ui and combat is role:combat', () => {
    const filing = read('gm-build-order/references/filing.md');
    expect(filing).toContain('a HUD ticket `role:ui`, a combat ticket `role:combat`');
    const visual = /\| `role:visual` \|([^|]*)\|/.exec(read('gm-core/references/roles.md'))?.[1];
    expect(visual).toBeDefined();
    expect(visual).not.toMatch(/HUD|menus/);
  });

  it('F: gm-build-order is the build-order skill every planning page names', () => {
    for (const page of [
      'gm-new-game/references/pipeline.md',
      'gm-new-game/references/planning.md',
      'gm-research/SKILL.md',
    ])
      expect(read(page), page).toContain('gm-build-order');
    expect(read('gm-new-game/references/pipeline.md')).not.toContain('`aiur-build`');
  });

  it('G: gm-build-order decides when tickets are queued', () => {
    expect(read('gm-build-order/SKILL.md')).toContain('A finished New Game conversation is that word');
    expect(read('gm-build-order/references/filing.md')).toContain('When they are queued: [step 4]');
  });

  it('H: gm-research names the research folder', () => {
    for (const page of ['pipeline.md', 'planning.md']) {
      const text = read(`gm-new-game/references/${page}`);
      expect(text, page).not.toMatch(/docs\/(<slug>\/)?research\//);
      expect(text, page).toContain('`gm-research`, section 3');
    }
  });

  it('I: approved media is replaced only when the creator asks', () => {
    const media = read('gm-new-game/references/game-media.md');
    expect(media).toContain('Media the creator supplied or approved stays until he asks for a new one (`gm-trailer`)');
    expect(media).not.toContain('Keep all three current');
  });

  it('J: the music runs through the cuts, with one planned crossfade at most', () => {
    const direction = read('gm-trailer/references/direction.md');
    expect(direction).not.toContain('Change the music between parts on a cut');
    expect(direction).toContain('[step 3](../SKILL.md#steps)');
  });

  it('K: gm-design-review owns the number of options', () => {
    for (const page of ['prototype-ladder.md', 'build-order-template.md', 'examples/blobs-ladder.md']) {
      const text = read(`gm-new-game/references/${page}`);
      expect(text, page).not.toContain('about ten options with images or audio');
      expect(text, page).toContain('how many: gm-design-review');
    }
  });
});
