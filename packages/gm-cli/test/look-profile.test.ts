import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { compareRims, profile } from '../src/look/profile.js';
import { profileChecks } from '../src/look/profile-check.js';
import { removedProfileKeys } from '../src/look/profile-history.js';
import type { Scope } from '../src/look/scope.js';
import { gm, tempDir } from './helpers.js';

async function control(file: string, uniform: boolean) {
  const svg = `<svg width="140" height="140" xmlns="http://www.w3.org/2000/svg"><rect width="140" height="140" fill="#191919"/><circle cx="70" cy="70" r="48" fill="#1e1e1e" stroke="${uniform ? '#5d5d5d' : '#1e1e1e'}" stroke-width="3"/>${uniform ? '' : '<path d="M 45 29 A 48 48 0 0 1 95 29 M 45 111 A 48 48 0 0 0 95 111" fill="none" stroke="#5d5d5d" stroke-width="3"/>'}</svg>`;
  await sharp(Buffer.from(svg)).png().toFile(file);
}

describe('look profile', () => {
  it('detects individual removed controls and records intentional retirements', async () => {
    const root = tempDir();
    execFileSync('git', ['init', '-q', root]);
    mkdirSync(join(root, 'design'));
    const manifest = join(root, 'design/look-profiles.json');
    const one = { screen: 'play', refBox: [20, 20, 100, 100] };
    const two = { screen: 'play', refBox: [140, 20, 100, 100] };
    const commit = () => {
      execFileSync('git', ['-C', root, 'add', '.']);
      execFileSync('git', [
        '-C',
        root,
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        'commit',
        '-qm',
        'profile',
      ]);
    };
    writeFileSync(manifest, JSON.stringify([one, two]));
    commit();
    const base = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    writeFileSync(manifest, JSON.stringify([one]));
    commit();
    expect(removedProfileKeys(root, 'design/look-profiles.json', base)).toEqual([JSON.stringify(['play', two.refBox])]);
    writeFileSync(manifest, JSON.stringify([one, { ...two, retired: true, reason: 'control removed' }]));
    commit();
    expect(removedProfileKeys(root, 'design/look-profiles.json', base)).toEqual([]);
    expect((await profileChecks(root, root))[1]).toMatchObject({
      status: 'warning',
      detail: expect.stringContaining('control removed'),
    });
  });
  it('rejects the measured #1586 rim and accepts the reference profile itself', () => {
    // Sampled luminance above fill, at 15 degree intervals, from the local research evidence.
    const reference = {
      values: [63, 45, 34, 19, 14, 3, 0, 2, 11, 13, 28, 32, 62, 31, 32, 16, 9, 2, 0, 3, 12, 21, 29, 42],
      modulation: 1,
    };
    const render = {
      values: [36, 33, 35, 34, 34, 35, 38, 33, 33, 35, 33, 33, 38, 30, 33, 34, 33, 33, 37, 32, 37, 34, 38, 37],
      modulation: 0.21052631578947367,
    };
    expect(compareRims(reference, reference).ok).toBe(true);
    expect(compareRims(reference, render).ok).toBe(false);
    expect(
      compareRims({ values: Array(24).fill(0), modulation: 0 }, { values: Array(24).fill(0), modulation: 0 }),
    ).toMatchObject({ measurable: false, ok: false });
  });
  it.skipIf(!process.env.GM_PROFILE_REFERENCE || !process.env.GM_PROFILE_RENDER)(
    'rejects the recorded glass render against its reference when local evidence is available',
    async () => {
      const root = tempDir();
      const ref = process.env.GM_PROFILE_REFERENCE!;
      const render = process.env.GM_PROFILE_RENDER!;
      const options = ['--shape', 'circle', '--ref-box', '21.5,11,144,144'];
      const same = await gm(['look', 'profile', ref, ref, ...options, '--cand-box', '21.5,11,144,144'], { cwd: root });
      expect(same.code).toBe(0);
      const different = await gm(['look', 'profile', ref, render, ...options, '--cand-box', '476,180,200,200'], {
        cwd: root,
      });
      expect(different.code).toBe(1);
    },
  );
  it('passes identical controls and rejects a uniform rim against bright arcs', async () => {
    const root = tempDir();
    await control(join(root, 'ref.png'), false);
    await control(join(root, 'flat.png'), true);
    const args = ['--shape', 'circle', '--ref-box', '22,22,96,96', '--cand-box', '22,22,96,96'];
    const same = await gm(['look', 'profile', 'ref.png', 'ref.png', ...args], { cwd: root });
    expect(same.code).toBe(0);
    expect(JSON.parse(same.out[0]!).edgeBandSsim).toBeCloseTo(1);
    const flat = await gm(['look', 'profile', 'ref.png', 'flat.png', ...args], { cwd: root });
    expect(flat.code).toBe(1);
    expect(JSON.parse(flat.out[0]!).modulationGap).toBeGreaterThan(0.25);
  });

  it('detects edge-band changes between the angular rim samples', async () => {
    const root = tempDir();
    const ref = join(root, 'ref.png'),
      render = join(root, 'render.png');
    await control(ref, false);
    await sharp(ref)
      .composite([
        {
          input: Buffer.from('<svg width="2" height="3"><rect width="2" height="3" fill="white"/></svg>'),
          left: 76,
          top: 22,
        },
      ])
      .png()
      .toFile(render);
    const box = { x: 22, y: 22, w: 96, h: 96 };
    const result = await profile(ref, render, 'circle', box, box);
    expect(result.edgeBandSsim).toBeLessThan(0.999);
  });

  it('samples the straight edge of a wide capsule at its ray intersection', async () => {
    const root = tempDir();
    const ref = join(root, 'capsule.png'),
      render = join(root, 'changed.png');
    const svg =
      '<svg width="240" height="140" xmlns="http://www.w3.org/2000/svg"><rect width="240" height="140" fill="#191919"/><rect x="20" y="30" width="200" height="80" rx="40" fill="#1e1e1e"/></svg>';
    await sharp(Buffer.from(svg)).png().toFile(ref);
    await sharp(ref)
      .composite([
        {
          input: Buffer.from('<svg width="8" height="5"><rect width="8" height="5" fill="white"/></svg>'),
          left: 139,
          top: 28,
        },
      ])
      .png()
      .toFile(render);
    const box = { x: 20, y: 30, w: 200, h: 80 };
    const result = await profile(ref, render, 'capsule', box, box);
    expect(result.render.values[2]!).toBeGreaterThan(result.reference.values[2]! + 100);
  });

  it('selects screen look evidence when a profile manifest is first added', async () => {
    const root = tempDir();
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root });
    git('init', '-q');
    mkdirSync(join(root, 'design'));
    mkdirSync(join(root, 'look'));
    mkdirSync(join(root, 'review'));
    writeFileSync(join(root, 'gm.manifest.json'), '{}');
    writeFileSync(
      join(root, 'review/decisions.json'),
      JSON.stringify({ screens: { play: { target: 'design/ref.png' } } }),
    );
    await control(join(root, 'design/ref.png'), false);
    writeFileSync(join(root, 'look/play.sheet.png'), 'sheet');
    const hash = (path: string) =>
      createHash('sha256')
        .update(readFileSync(join(root, path)))
        .digest('hex');
    writeFileSync(
      join(root, 'look/play.sheet.png.json'),
      JSON.stringify({
        sheet: hash('look/play.sheet.png'),
        target: hash('design/ref.png'),
        still: hash('design/ref.png'),
      }),
    );
    git('add', '-A');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD').toString().trim();
    writeFileSync(
      join(root, 'design/look-profiles.json'),
      JSON.stringify([
        {
          screen: 'play',
          reference: 'design/ref.png',
          render: 'design/ref.png',
          shape: 'circle',
          refBox: [22, 22, 96, 96],
          candBox: [22, 22, 96, 96],
        },
      ]),
    );
    git('add', '-A');
    git('commit', '-qm', 'profile');
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out[0]!).stills).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'look/play.sheet.png', status: 'missing' })]),
    );
  });

  it('runs declared profiles inside look check and fails malformed declarations', async () => {
    const root = tempDir();
    execFileSync('git', ['init', '-q', root]);
    writeFileSync(join(root, 'gm.manifest.json'), '{}');
    mkdirSync(join(root, 'design'));
    await control(join(root, 'design/ref.png'), false);
    await control(join(root, 'design/flat.png'), true);
    mkdirSync(join(root, 'review'));
    mkdirSync(join(root, 'look'));
    writeFileSync(
      join(root, 'review/decisions.json'),
      JSON.stringify({ screens: { play: { target: 'design/ref.png' } } }),
    );
    writeFileSync(join(root, 'look/play.sheet.png'), 'sheet');
    const hash = (path: string) =>
      createHash('sha256')
        .update(readFileSync(join(root, path)))
        .digest('hex');
    writeFileSync(
      join(root, 'look/play.sheet.png.json'),
      JSON.stringify({
        sheet: hash('look/play.sheet.png'),
        target: hash('design/ref.png'),
        still: hash('design/flat.png'),
      }),
    );
    const manifest = join(root, 'design/look-profiles.json');
    writeFileSync(
      manifest,
      JSON.stringify([
        {
          screen: 'play',
          reference: 'design/ref.png',
          render: 'design/flat.png',
          shape: 'circle',
          refBox: [22, 22, 96, 96],
          candBox: [22, 22, 96, 96],
        },
        {
          screen: 'play',
          reference: 'design/ref.png',
          render: 'design/flat.png',
          shape: 'circle',
          refBox: [23, 23, 94, 94],
          candBox: [23, 23, 94, 94],
        },
      ]),
    );
    execFileSync('git', ['-C', root, 'add', '.']);
    execFileSync('git', [
      '-C',
      root,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-qm',
      'fixture',
    ]);
    const result = await gm(['look', 'check', '--json'], { cwd: root });
    expect(result.code).toBe(1);
    expect(JSON.stringify(result.out)).toContain('modulation gap');
    const base = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    writeFileSync(join(root, 'notes.txt'), 'unrelated change');
    execFileSync('git', ['-C', root, 'add', 'notes.txt']);
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'notes']);
    const inherited = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(inherited.code).toBe(0);
    expect(JSON.parse(inherited.out[0]!).inherited).toEqual(
      expect.arrayContaining([expect.objectContaining({ detail: expect.stringContaining('modulation gap') })]),
    );
    const declarations = JSON.parse(readFileSync(manifest, 'utf8')) as unknown[];
    writeFileSync(manifest, JSON.stringify([declarations[0]]));
    execFileSync('git', ['-C', root, 'add', 'design/look-profiles.json']);
    execFileSync('git', [
      '-C',
      root,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-qm',
      'drop control',
    ]);
    const partial = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(partial.out[0]).toContain('removed control profiles');
    const referenceBytes = readFileSync(join(root, 'design/ref.png'));
    const renderBytes = readFileSync(join(root, 'design/flat.png'));
    const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
    const scope = {
      screens: {
        play: {
          target: 'design/ref.png',
          targetImage: referenceBytes.toString('base64'),
          targetHash: digest(referenceBytes),
          sheetStill: digest(renderBytes),
          stills: [{ path: 'design/flat.png', image: renderBytes.toString('base64') }],
        },
      },
    } as unknown as Scope;
    rmSync(join(root, 'design/ref.png'));
    rmSync(join(root, 'design/flat.png'));
    const replay = await profileChecks(root, root, scope, new Set(['play']));
    expect(replay[0]).toMatchObject({ status: 'fail', detail: expect.stringContaining('modulation gap') });
    writeFileSync(join(root, 'design/ref.png'), referenceBytes);
    await control(join(root, 'design/flat.png'), false);
    const stale = await gm(['look', 'check', '--json'], { cwd: root });
    expect(stale.code).toBe(1);
    expect(JSON.stringify(stale.out)).toContain('profile images do not match');
    writeFileSync(manifest, '{}');
    const invalid = await gm(['look', 'check', '--json'], { cwd: root });
    expect(invalid.code).toBe(1);
    expect(JSON.stringify(invalid.out)).toContain('invalid profile');
    writeFileSync(manifest, execFileSync('git', ['-C', root, 'show', `${base}:design/look-profiles.json`]));
    execFileSync('git', ['-C', root, 'mv', 'design/look-profiles.json', 'design/moved-profiles.json']);
    execFileSync('git', [
      '-C',
      root,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-qm',
      'remove profiles',
    ]);
    const removed = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(removed.code).toBe(1);
    expect(removed.out[0]).toContain('control profile manifest was removed');
  });
});
