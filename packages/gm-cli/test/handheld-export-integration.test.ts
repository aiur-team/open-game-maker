import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { readPak } from '../src/handheld/pack.js';
import { stageMiniForPublish } from '../src/handheld/publish-step.js';
import { smokePak } from '../src/handheld/smoke.js';
import { gm } from './helpers.js';
import { portableFixture } from './portable-export-fixture.js';

const ogmrt = process.env.OGMRT_BIN;

it.skipIf(!ogmrt)('packages a real Mini export through the publish step and runs it natively', async () => {
  const fixture = await portableFixture();
  const snapshot = join(fixture.cwd, 'snapshot');
  const sdk = '0.0.0-core.531e049a4b80';
  await mkdir(snapshot);
  await writeFile(join(snapshot, 'manifest.json'), JSON.stringify({ ...fixture.manifest, sdk }));
  const checks: string[] = [];
  const exported = new Map<string, Buffer>();
  await stageMiniForPublish({
    snapshot,
    scratch: fixture.cwd,
    checkout: fixture.cwd,
    slug: fixture.manifest.id,
    ogmrt: ogmrt!,
    async exportBundle(out) {
      const result = await gm(['export', '--profile', 'mini', '--out', out, '--json'], { cwd: fixture.cwd });
      expect(result.code, [...result.out, ...result.err].join('\n')).toBe(0);
      expect(JSON.parse(result.out[0]!)).toMatchObject({ ok: true, outputDir: out });
      const filesRoot = join(out, 'game', 'files');
      for (const name of await readdir(filesRoot)) exported.set(name, await readFile(join(filesRoot, name)));
    },
    passCheck: (name) => checks.push(name),
    failCheck: async (name) => {
      checks.push(`failed ${name}`);
    },
    warn: (message) => {
      throw new Error(`Unexpected budget warning: ${message}`);
    },
  });

  expect(checks).toEqual(['handheld export', 'handheld pak', 'handheld smoke']);
  expect(await readdir(join(snapshot, 'handheld'))).toEqual([
    'portable-signals-mini.ogmpak',
    'portable-signals-mini.ogmpak.json',
  ]);
  const pak = join(snapshot, 'handheld/portable-signals-mini.ogmpak');
  const { manifest, entries } = await readPak(pak);
  const members = new Map<string, Buffer>();
  for await (const member of entries) members.set(member.path, member.bytes);
  expect(manifest).toMatchObject({ kind: 'ogm', sdk, slug: 'portable-signals', entry: 'game.js' });
  expect(exported.size).toBe(1);
  const [miniName, miniBytes] = [...exported][0]!;
  expect(miniName).not.toBe(fixture.miniName);
  expect(miniName).toBe(`${createHash('sha256').update(miniBytes).digest('hex')}.png`);
  expect(members.get(`files/${miniName}`)).toEqual(miniBytes);
  expect(members.has(`files/${fixture.desktopName}`)).toBe(false);
  const bytes = await readFile(pak);
  expect(JSON.parse(await readFile(`${pak}.json`, 'utf8'))).toEqual({
    ...manifest,
    pakSha256: createHash('sha256').update(bytes).digest('hex'),
    pakBytes: bytes.length,
  });
  expect(await smokePak(pak, ogmrt!)).toMatchObject({
    kind: 'ogm',
    ticks: 300,
    state: { tick: 300, state: { ticks: 300, marker: `./files/${miniName}` } },
  });
});
