import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { assetFacts, isoPackFacts } from '../../src/scene-check/facts.js';
import { gm, tempDir } from '../helpers.js';
import { FENCE, installAdapter } from './adapter.js';
import { tiled, yard } from './fixture.js';

const SET = 'test-tiles';

/** A game folder holding the yard; `broken` stands its guard inside a house wall (a failing high check). */
function game(broken: boolean): string {
  const dir = tempDir('gm-scene-');
  writeFileSync(join(dir, 'gm.lock.json'), JSON.stringify({ v: 1, set: SET }));
  installAdapter(dir, SET);
  mkdirSync(join(dir, 'maps'));
  const fixture = yard();
  if (broken) fixture.spawns[1] = { name: 'guard', x: 3, y: 3 };
  writeFileSync(join(dir, 'maps', 'yard.json'), JSON.stringify(tiled(fixture)));
  // The game's asset list says the flower ships only an S facing; the yard places it facing E.
  const assets = [{ id: 'pack:flower', meta: { sprite: { facings: { S: 'flower.png' } } } }];
  writeFileSync(join(dir, 'assets.lock.json'), JSON.stringify({ version: 1, assets }));
  return dir;
}

describe('gm verify scene', () => {
  it('fails on a high finding, writes the ranked list and overlay, and passes with it listed as known', async () => {
    const dir = game(true);
    const frame = ['--center', '6,6', '--view', '300x300'];
    const out = join(dir, 'report');
    const failed = await gm(['verify', 'scene', dir, 'yard', ...frame, '--out', out, '--overlay', join(dir, 'o.png')], {
      cwd: dir,
    });
    expect(failed.code).toBe(1);
    // The fixture ids carry no measured edges: the runs went unchecked, which fails closed until the
    // worker lists it as a known limitation, so an unmeasured fence can never pass silently.
    expect(failed.out.join('\n')).toMatch(/high \| `facts\/unmeasured-edge`/);
    expect(existsSync(join(dir, 'o.png'))).toBe(true);
    const report = JSON.parse(readFileSync(`${out}.json`, 'utf8')) as { findings: { id: string; rank: number }[] };
    expect(report.findings[0]).toMatchObject({ id: 'no-overlap/actor-in-solid', rank: 1 });
    expect(readFileSync(`${out}.md`, 'utf8')).toContain('### Scene structure: yard — FAIL');
    const allow = [
      '--allow',
      'no-overlap/actor-in-solid',
      '--allow',
      'facing',
      '--allow',
      'facts/unmeasured-edge',
      '--allow',
      'facts/unsupported-layer',
    ];
    const known = await gm(['verify', 'scene', dir, 'yard', ...frame, ...allow], {
      cwd: dir,
    });
    expect(known.code, known.out.join('\n')).toBe(0);
    expect(known.out.join('\n')).toContain('high (known limitation)');
    expect(known.out.join('\n')).toContain('facing/unshipped');
  }, 60_000);

  it('takes the facts from the adapter the game has installed, and refuses a set without any', async () => {
    const dir = game(false);
    const verify = async (set: string) => {
      writeFileSync(join(dir, 'gm.lock.json'), JSON.stringify({ v: 1, set }));
      return gm(['verify', 'scene', dir, 'yard'], { cwd: dir });
    };
    const missing = await verify('other-tiles');
    expect(missing.code).toBe(2);
    expect(missing.err.join('\n')).toContain('@gm/pack-other-tiles is not installed');
    installAdapter(dir, 'flat-tiles', 'export const conventions = {};');
    const flat = await verify('flat-tiles');
    expect(flat.code).toBe(2);
    expect(flat.err.join('\n')).toContain('measures no isometric tile');
    installAdapter(dir, 'broken-tiles', "throw new Error('no such module');");
    const broken = await verify('broken-tiles');
    expect(broken.code).toBe(1);
    expect(broken.err.join('\n')).toContain('cannot load @gm/pack-broken-tiles');
    // A set name is data of the game: it names an adapter, never a folder inside or outside one.
    installAdapter(dir, 'test-tiles/nested');
    expect((await verify('test-tiles/nested')).code).toBe(2);
  });
});

describe('isometric pack facts', () => {
  const measured = {
    conventions: { tile: { value: { footprint: [128, 64] } } },
    structuralImageBounds: { value: { [FENCE]: { size: [128, 256] } } },
    structuralCardFacts: (id: string) =>
      id === FENCE
        ? {
            E: { edges: { value: ['yMax'] }, alpha_bounds: { value: [0, 92, 81, 240] } },
            N: { edges: { value: ['xMax'] } },
          }
        : undefined,
  };

  it('reads measured edges and alpha bounds from the adapter, and nothing it did not measure', () => {
    const facts = isoPackFacts(SET, measured)!.asset(FENCE)!;
    expect(facts.edges).toEqual({ E: 'yMax', N: 'xMax' });
    expect(facts.alpha).toEqual({ E: [0, 92, 81, 240] });
    expect(facts.size).toEqual([128, 256]);
    expect(isoPackFacts(SET, { conventions: measured.conventions })!.asset(FENCE)).toBeUndefined();
    expect(isoPackFacts(SET, {})).toBeUndefined();
  });

  it('gives a derived copy its source facts, so a game-cropped wall is checked like the pack wall', () => {
    const pack = isoPackFacts(SET, measured)!;
    const lock = { 't3:game/fence-copy': { derived_from: [FENCE] } };
    expect(assetFacts(pack, lock, 't3:game/fence-copy')?.edges?.E).toBe('yMax');
  });
});

describe('gm verify scene frame', () => {
  it('refuses an empty frame, which would hide every void past the map edge', async () => {
    const dir = game(false);
    const { code } = await gm(['verify', 'scene', dir, 'yard', '--view', '0x844'], { cwd: dir });
    expect(code).toBe(2);
  }, 60_000);

  it('reads a render at the camera aspect for the lighting checks and refuses one of another shape', async () => {
    const dir = game(false);
    const png = (width: number, height: number) =>
      sharp({ create: { width, height, channels: 4, background: { r: 30, g: 30, b: 30, alpha: 1 } } })
        .png()
        .toBuffer();
    writeFileSync(join(dir, 'wide.png'), await png(600, 300));
    const view = [
      '--view',
      '300x300',
      '--center',
      '6,6',
      '--allow',
      'no-overlap',
      '--allow',
      'facts',
      '--allow',
      'facing',
    ];
    const refused = await gm(['verify', 'scene', dir, 'yard', ...view, '--frame', 'wide.png'], { cwd: dir });
    expect(refused.code).toBe(2);
    // A 2x device-pixel render of the same 300x300 view is accepted.
    writeFileSync(join(dir, 'frame.png'), await png(600, 600));
    const ok = await gm(['verify', 'scene', dir, 'yard', ...view, '--frame', 'frame.png'], { cwd: dir });
    expect(ok.code, ok.out.join('\n')).toBe(0);
  }, 120_000);
});
