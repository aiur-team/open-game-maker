import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { pollIntake, type ImportRunner } from '../src/main.js';
import type { MapImportRunner } from '../src/maps.js';

const temporary: string[] = [];
const rights = { uses: ['vision-input'], audience: 'private', redistribution: 'none', processing: 'local-only' };
const result = { collection: 't1:vtt-maps@v1', status: 'awaiting-license', license: null, rights } as const;
const map = (id: string, md5: string) => ({ path: `${id}.png`, drive_id: id, md5 });

async function fixture() {
  const root = await mkdtemp(join(process.env.TMPDIR ?? '/tmp', 'ogm-map-intake-'));
  temporary.push(root);
  const assets = join(root, 'assets');
  const inbox = join(assets, 'inbox');
  const state = join(root, 'state');
  const entries: Array<Record<string, unknown>> = [];
  return {
    assets,
    state,
    async add(revision: number, files: ReturnType<typeof map>[], name = 'Maps') {
      const directory = join(inbox, 'quarantine', `${name}-${revision}`);
      await mkdir(directory, { recursive: true });
      const manifest = {
        schema: 'ogm-drive-drop/1',
        drop_id: name,
        name,
        revision,
        kind: 'folder',
        integrity_ok: true,
        usage_rights: rights,
        files,
      };
      await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest));
      entries.push({ drop_id: name, name, revision, manifest: `quarantine/${name}-${revision}/manifest.json` });
      await writeFile(join(inbox, 'queue.jsonl'), `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`);
      return directory;
    },
  };
}

async function receipt(directory: string) {
  return JSON.parse(await readFile(join(directory, 'maps-tagged.json'), 'utf8')) as Record<string, unknown>;
}

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe('private Maps queue', () => {
  it('tags the latest cumulative revision, preserves legacy intake, and picks up a later new file automatically', async () => {
    const { assets, state, add } = await fixture();
    const older = await add(0, [map('bridge', 'a')]);
    const latest = await add(1, [map('bridge', 'b'), map('town', 'c')]);
    const legacy = { status: 'awaiting-license', tagging: 'pending' };
    await writeFile(join(older, 'intake.json'), JSON.stringify(legacy));
    const runMaps = vi.fn<MapImportRunner>().mockResolvedValue(result);
    const run = vi.fn<ImportRunner>();
    const options = { assetsRoot: assets, stateDir: state, mode: 'maps' as const, runMaps, run, emit: vi.fn() };
    await expect(pollIntake(options)).resolves.toEqual({ hadError: false });
    expect(runMaps).toHaveBeenCalledOnce();
    expect(runMaps.mock.calls[0]?.[0].manifestPath).toBe(join(latest, 'manifest.json'));
    expect(run).not.toHaveBeenCalled();
    expect(await receipt(latest)).toMatchObject({ ...result, tagging: 'complete', confirmed_by: null });
    expect(await receipt(older)).toMatchObject({ status: 'duplicate', collection: result.collection });
    expect(JSON.parse(await readFile(join(older, 'intake.json'), 'utf8'))).toEqual(legacy);
    await pollIntake(options);
    expect(runMaps).toHaveBeenCalledOnce();
    const next = await add(2, [map('bridge', 'b'), map('town', 'c'), map('fresh', 'd')]);
    await pollIntake(options);
    expect(runMaps).toHaveBeenCalledTimes(2);
    expect(await receipt(next)).toMatchObject({ tagging: 'complete', rights });
    expect(JSON.parse(await readFile(join(state, 'intake', 'maps-status.json'), 'utf8'))).toMatchObject({
      open: 0,
      counts: { 'awaiting-license': 2, duplicate: 1 },
    });
  });

  it('leaves incomplete revisions open, avoids running the same failed batch again, and lets ordinary packs proceed', async () => {
    const { assets, state, add } = await fixture();
    const older = await add(0, [map('bridge', 'a')]);
    const latest = await add(1, [map('bridge', 'a'), map('town', 'b')]);
    await add(0, [map('pack', 'c')], 'Props');
    const runMaps = vi.fn<MapImportRunner>().mockRejectedValue(new Error('Qwen retry required'));
    const run = vi
      .fn<ImportRunner>()
      .mockResolvedValue({ collection: 't1:props@v1', status: 'awaiting-license', license: null });
    const options = { assetsRoot: assets, stateDir: state, runMaps, run, emit: vi.fn() };
    await expect(pollIntake({ ...options, mode: 'packs' })).resolves.toEqual({ hadError: false });
    expect(run).toHaveBeenCalledOnce();
    expect(runMaps).not.toHaveBeenCalled();
    await expect(pollIntake({ ...options, mode: 'maps' })).resolves.toEqual({ hadError: true });
    expect(runMaps).toHaveBeenCalledOnce();
    await expect(stat(join(latest, 'maps-tagged.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(join(older, 'maps-tagged.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    runMaps.mockResolvedValue(result);
    await expect(pollIntake({ ...options, mode: 'maps' })).resolves.toEqual({ hadError: false });
    expect(runMaps).toHaveBeenCalledTimes(2);
    expect(await receipt(latest)).toMatchObject({ tagging: 'complete' });
    expect(await receipt(older)).toMatchObject({ status: 'duplicate' });
  });
});
