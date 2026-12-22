import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it } from 'vitest';

import { writeHostGrants } from '../../../scripts/test/host-grant-file.js';
import { gm, tempDir } from './helpers.js';
import { portableFixture } from './portable-export-fixture.js';
import { git } from './publish-game-fixture.js';

/* #3660: files the host granted to a private game never leave it in an export, also after the grant is gone. */

const file = { path: 'data/places.lua', sha256: 'a'.repeat(64), allow: 'street-address' };
const clean = JSON.stringify({ baseReleaseId: null, baseSha: null, entries: [], hostFileGrants: false });

function host() {
  const home = tempDir('gm-export-grants-');
  const data = join(home, 'data');
  mkdirSync(data);
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'));
  db.exec(`
    CREATE TABLE games (id TEXT, slug TEXT, github_owner TEXT, github_repo TEXT, published_release_id TEXT);
    CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE builds (id TEXT, release_notes_json TEXT);
    CREATE TABLE releases (id TEXT, build_id TEXT);
    CREATE TABLE branches (game_id TEXT, name TEXT, latest_build_id TEXT);
    INSERT INTO games VALUES ('g_castle', 'castle', 'Example', 'Castle', 'rel_1');
    INSERT INTO releases VALUES ('rel_1', 'build_released');
    INSERT INTO branches VALUES ('g_castle', 'main', 'build_latest'), ('g_castle', 'draft', 'build_draft');
    INSERT INTO builds VALUES ('build_released', NULL), ('build_latest', NULL), ('build_draft', NULL);
  `);
  db.close();
  return {
    home,
    env: { OGM_DATA_DIR: data },
    grant: (files = [file]) =>
      writeHostGrants(home, { gameId: 'g_castle', slug: 'castle', repo: 'example/castle' }, files),
    registry(sql: string, ...values: string[]) {
      const registry = new DatabaseSync(join(data, 'ogm.sqlite3'));
      registry.prepare(sql).run(...values);
      registry.close();
    },
  };
}

async function portableGame(origin: string | null = 'https://github.com/Example/Castle.git') {
  const { cwd } = await portableFixture();
  git(cwd, 'init', '-q');
  if (origin) git(cwd, 'remote', 'add', 'origin', origin);
  return cwd;
}

type Host = ReturnType<typeof host>;

async function check(cwd: string, { home, env }: Host, ...flags: string[]) {
  const result = await gm(['check', 'assets', '--export', 'shareable', '--json', ...flags], { cwd, home, env });
  return { code: result.code, text: [...result.out, ...result.err].join('\n') };
}

describe('exporting a private game with host file grants', () => {
  it('refuses while the host grants it files, and names neither the file nor its content', async () => {
    const cwd = await portableGame();
    const machine = host();
    expect(await check(cwd, machine)).toMatchObject({ code: 0 });
    const path = machine.grant();
    const refused = await check(cwd, machine);
    expect(refused).toMatchObject({ code: 1, text: expect.stringContaining('host grants this private game files') });
    expect(refused.text).not.toContain(file.path);
    writeFileSync(path, '{');
    expect(await check(cwd, machine)).toMatchObject({ code: 1 });
    machine.grant([]);
    expect(await check(cwd, machine)).toMatchObject({ code: 0 });
  });

  it('refuses after the grant is gone until every served build is known to be clean', async () => {
    const cwd = await portableGame();
    const machine = host();
    rmSync(machine.grant());
    machine.registry('INSERT INTO app_meta VALUES (?, ?)', 'host-file-grants:g_castle', 'then');
    const record = 'UPDATE builds SET release_notes_json = ? WHERE id = ?';
    expect(await check(cwd, machine)).toMatchObject({ code: 1 });
    machine.registry(record, clean, 'build_released');
    expect(await check(cwd, machine)).toMatchObject({ code: 1 });
    machine.registry(record, clean, 'build_latest');
    expect(await check(cwd, machine)).toMatchObject({ code: 0 });
    machine.registry(record, '{', 'build_released');
    expect(await check(cwd, machine)).toMatchObject({ code: 1 });
  });

  it('refuses a source without a GitHub origin only on a host that grants files to some game', async () => {
    const cwd = await portableGame(null);
    const machine = host();
    expect(await check(cwd, machine)).toMatchObject({ code: 0 });
    machine.grant();
    expect(await check(cwd, machine)).toMatchObject({
      code: 1,
      text: expect.stringContaining('no GitHub origin'),
    });
    expect(await check(await portableGame('https://github.com/example/other.git'), machine)).toMatchObject({ code: 0 });
  });

  it('is part of every export command, before it writes anything', async () => {
    const cwd = await portableGame();
    const machine = host();
    const { home, env } = machine;
    const out = join(cwd, 'bundle');
    machine.grant();
    const portable = await gm(['export', '--profile', 'mini', '--out', out, '--json'], { cwd, home, env });
    expect(portable.code).toBe(1);
    expect(portable.out.join('\n')).toContain('host grants this private game files');

    const dist = join(cwd, 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<title>Castle</title>');
    writeFileSync(join(dist, 'manifest.json'), '{"id":"castle"}');
    writeFileSync(join(dist, 'credits.json'), '{"version":1,"packs":[]}');
    writeFileSync(join(dist, 'assets.lock.json'), '{"version":1,"family":"any","pov":"side","assets":[]}');
    const page = join(cwd, 'game.zip');
    const web = await gm(['export', 'html', '--mode', 'personal', '--out', page], { cwd, home, env });
    expect(web.code).toBe(1);
    expect([...web.out, ...web.err].join('\n')).toContain('host grants this private game files');
    for (const path of [out, page]) await expect(access(path)).rejects.toThrow();
  });
});
