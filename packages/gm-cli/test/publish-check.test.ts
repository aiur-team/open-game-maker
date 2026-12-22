import { createHash } from 'node:crypto';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { createLibraryInventory } from '@ogm/asset-cards';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { git } from './publish-game-fixture.js';

function fixture(visibility: 'private' | 'public' = 'private') {
  const root = tempDir('publish-check-');
  const repo = join(root, 'repo');
  const game = join(repo, 'games', 'blobs');
  const data = join(root, 'data');
  const envDir = join(root, '.config', 'ogm', 'env');
  mkdirSync(join(game, 'docs'), { recursive: true });
  mkdirSync(data);
  mkdirSync(envDir, { recursive: true });
  writeFileSync(join(envDir, 'api.env'), 'OGM_INSTANCE_REPO=owner/games\n');
  writeFileSync(join(envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${data}\n`);
  writeFileSync(join(game, 'package.json'), JSON.stringify({ scripts: { build: 'build', test: 'test' } }));
  writeFileSync(join(game, 'assets.lock.json'), JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }));
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'));
  db.exec(`
    CREATE TABLE games (id TEXT, slug TEXT, github_path TEXT, github_owner TEXT, github_repo TEXT, repo_visibility TEXT, visibility TEXT DEFAULT 'private');
    CREATE TABLE user (name TEXT, email TEXT);
    CREATE TABLE allowed_users (email TEXT PRIMARY KEY, role TEXT, added_by TEXT NOT NULL, added_at TEXT);
    CREATE TABLE qa_users (email TEXT PRIMARY KEY REFERENCES allowed_users(email));
  `);
  db.prepare(
    'INSERT INTO games (id, slug, github_path, github_owner, github_repo, repo_visibility) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('g_blobs', 'blobs', 'games/blobs', null, null, visibility);
  db.prepare('INSERT INTO user VALUES (?, ?)').run('Sample Name', 'sample@example.invalid');
  db.close();
  writeFileSync(join(data, 'blocklist.txt'), '');
  git(repo, 'init', '-q');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/owner/games.git');
  const commit = () => {
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'fixture');
  };
  const check = (
    args: string[] = [],
    env: Record<string, string> = {},
    repoVisibility: 'public' | 'private' | null = 'private',
  ) =>
    gm(
      [
        'publish',
        'blobs',
        '--check',
        '--checkout',
        repo,
        ...(repoVisibility ? ['--repo-visibility', repoVisibility] : []),
        ...args,
      ],
      {
        cwd: repo,
        home: root,
        env: { OGM_DATA_DIR: data, ...env },
      },
    );
  return { root, repo, game, data, envDir, commit, check };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('gm publish --check', () => {
  it('checks a clean committed tree without contacting the API or uploading', async () => {
    const f = fixture();
    const network = vi.fn(() => {
      throw new Error('network was used');
    });
    vi.stubGlobal('fetch', network);
    f.commit();

    const result = await f.check();
    expect(result.code).toBe(0);
    expect(network).not.toHaveBeenCalled();
  });

  it('accepts QA media references and still reports real addresses', async () => {
    const f = fixture();
    const notes = join(f.game, 'docs', 'decisions.md');
    const reference =
      '[QA capture](assets-local/review/blobs/996-clip/ee908d0b/jiggle/page@22f4a9c7bd192fec4eff27eef7870701.webm)';
    writeFileSync(notes, reference);
    f.commit();
    expect(await f.check()).toMatchObject({ code: 0, err: [] });

    writeFileSync(notes, `${reference} Contact qa@example.org.`);
    f.commit();
    expect(await f.check()).toMatchObject({
      code: 1,
      err: ['games/blobs/docs/decisions.md: personal information (email address) at line 1'],
    });
  });

  it('reports the publish message for a token in a game document', async () => {
    const f = fixture();
    writeFileSync(join(f.game, 'docs', 'art.md'), `ghp_${'x'.repeat(25)}\n`);
    f.commit();

    const result = await f.check();
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('games/blobs/docs/art.md: token-like string at line 1');
  });

  it('reports the publish message for unregistered image bytes', async () => {
    const f = fixture();
    writeFileSync(join(f.game, 'docs', 'mock.png'), Buffer.alloc(32 * 1024 + 1, 65));
    f.commit();

    const result = await f.check();
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('games/blobs/docs/mock.png: asset bytes are not in assets.lock.json');
  });
});

describe('gm publish --check source and staging policies', () => {
  it('checks committed source references with the same message as publish', async () => {
    const f = fixture();
    mkdirSync(join(f.game, 'src'));
    writeFileSync(join(f.game, 'src', 'main.ts'), 'export const image = "t3:blobs/missing";\n');
    writeFileSync(join(f.game, '.gitattributes'), 'src export-ignore\n');
    f.commit();
    const bad = git(f.repo, 'rev-parse', 'HEAD');

    writeFileSync(join(f.game, 'src', 'main.ts'), 'export const image = "unused";\n');
    f.commit();
    const result = await f.check(['--sha', bad]);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain(
      'assets.lock.json does not list assets the code uses:\nt3:blobs/missing (src/main.ts)\nTry: gm assets use <id>',
    );
    expect((await f.check()).code).toBe(0);
  });

  it('reports the CLI inventory failure as well as the hosted boundary refusal', async () => {
    const f = fixture();
    writeFileSync(join(f.game, 'assets.lock.json'), '{invalid');
    f.commit();
    const result = await f.check();
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('cannot read game asset lock:');
    expect(result.err.join('\n')).toContain('gate error: SyntaxError');
  });

  it('does not let a linked source directory bypass the reference scan', async () => {
    const f = fixture();
    mkdirSync(join(f.game, 'src'));
    mkdirSync(join(f.game, 'library'));
    writeFileSync(join(f.game, 'library', 'linked.ts'), 'export const image = "t3:blobs/missing";\n');
    symlinkSync('../library', join(f.game, 'src', 'shared'));
    f.commit();
    const result = await f.check();
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('src/shared: publish source must be a regular file');
  });

  it('retries when the host library needed for release verification is unavailable', async () => {
    const f = fixture();
    const library = join(f.root, 'library');
    mkdirSync(library);
    writeFileSync(join(library, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
    writeFileSync(join(f.game, 'assets.inventory.json'), await createLibraryInventory(library, []));
    f.commit();
    const result = await f.check();
    expect(result.code).toBe(75);
    expect(result.err.join('\n')).toContain('host asset library verification is unavailable');
  });

  it('rejects asset entries that publish would refuse during staging', async () => {
    const f = fixture();
    writeFileSync(
      join(f.game, 'assets.lock.json'),
      JSON.stringify({
        version: 1,
        family: 'any',
        pov: 'iso',
        assets: [
          {
            id: 't3:blobs/audio',
            path: 'audio/example.ogg',
            source: 'blob',
            sha256: 'a'.repeat(64),
            license: 'LicenseRef-made-by-agent',
            rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
            added: '2026-12-06',
          },
        ],
      }),
    );
    f.commit();
    const result = await f.check([], { OGM_BLOB_ROOT: f.root });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain(
      'cannot stage game assets: asset t3:blobs/audio cannot be used in a published build: missing-license-metadata',
    );
  });
});

describe('gm publish --check source privacy and catalogue rights', () => {
  it('does not disclose secret-like source text in added CLI diagnostics', async () => {
    const f = fixture();
    const secret = `ghp_${'x'.repeat(25)}`;
    mkdirSync(join(f.game, 'src'));
    writeFileSync(join(f.game, 'src', 'main.ts'), `export const image = "t3:blobs/${secret}";\n`);
    f.commit();
    const reference = await f.check();
    expect(reference.code).toBe(1);
    expect(reference.err.join('\n')).toContain('token-like string');
    expect(reference.err.join('\n')).not.toContain(secret);

    writeFileSync(join(f.game, 'assets.lock.json'), `{"token":"${secret}`);
    f.commit();
    const malformed = await f.check();
    expect(malformed.code).toBe(1);
    expect(malformed.err.join('\n')).not.toContain(secret);
  });

  it('checks catalogue rights using the registered game and instance audience', async () => {
    const f = fixture('public');
    const db = new DatabaseSync(join(f.data, 'ogm.sqlite3'));
    db.exec("UPDATE games SET visibility = 'listed'");
    db.close();
    const bytes = 'private fixture audio';
    const hash = createHash('sha256').update(bytes).digest('hex');
    const blobs = join(f.root, 'blobs');
    mkdirSync(join(blobs, 'blobs', 'sha256'), { recursive: true });
    writeFileSync(join(blobs, 'blobs', 'sha256', hash), bytes);
    writeFileSync(join(f.envDir, 'api.env'), `OGM_INSTANCE_REPO=owner/games\nOGM_BLOB_ROOT=${blobs}\n`);
    writeFileSync(
      join(f.game, 'assets.lock.json'),
      JSON.stringify({
        version: 1,
        family: 'any',
        pov: 'iso',
        audience: 'private',
        assets: [
          {
            id: 't3:blobs/audio',
            sha256: hash,
            path: 'audio/example.ogg',
            source: 'blob',
            license: 'LicenseRef-made-by-agent',
            rights: { uses: ['in-game'], audience: 'private', redistribution: 'none', attribution: null },
            credit: {
              pack: 'fixture',
              title: 'Fixture',
              licenseSource: 'created for this game',
              attribution: 'none',
              source: { label: 'fixture' },
            },
            added: '2026-12-06',
          },
        ],
      }),
    );
    f.commit();
    const publicResult = await f.check([], { OGM_INSTANCE_AUDIENCE: 'private' });
    expect(publicResult.code).toBe(1);
    expect(publicResult.err.join('\n')).toContain('asset rights prohibit redistribution to this catalogue:');

    writeFileSync(
      join(f.envDir, 'api.env'),
      `OGM_INSTANCE_REPO=owner/games\nOGM_INSTANCE_AUDIENCE=private\nOGM_BLOB_ROOT=${blobs}\n`,
    );
    const privateResult = await f.check();
    expect(privateResult).toMatchObject({ code: 0, err: [] });
  });
});

describe('gm publish --check host policy and selected commits', () => {
  it('uses the host privacy terms and blocklist as the release gate does', async () => {
    const f = fixture('public');
    const bytes = 'not redistributable';
    writeFileSync(join(f.game, 'docs', 'named.txt'), 'Sample Name\n');
    writeFileSync(join(f.game, 'docs', 'blocked.txt'), bytes);
    writeFileSync(join(f.data, 'blocklist.txt'), createHash('sha256').update(bytes).digest('hex'));
    f.commit();

    const result = await f.check();
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain(
      'games/blobs/docs/named.txt: personal information (profile term) at line 1',
    );
    expect(result.err.join('\n')).toContain('games/blobs/docs/blocked.txt: file matches a non-redistributable asset');
  });

  it('checks the selected commit and ignores other games and uncommitted files', async () => {
    const f = fixture();
    const other = join(f.repo, 'games', 'other', 'docs');
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, 'other.md'), `ghp_${'x'.repeat(25)}\n`);
    f.commit();
    const clean = git(f.repo, 'rev-parse', 'HEAD');
    writeFileSync(join(f.game, 'docs', 'dirty.md'), `ghp_${'x'.repeat(25)}\n`);
    expect((await f.check()).code).toBe(0);
    f.commit();
    expect((await f.check()).code).toBe(1);
    expect((await f.check(['--sha', clean])).code).toBe(0);
  });

  it('fails closed when the host policy or blocklist is unavailable', async () => {
    const f = fixture('public');
    f.commit();
    expect((await f.check([], { OGM_DATA_DIR: join(f.root, 'missing') })).code).toBe(75);
    expect((await f.check([], { OGM_ENV_DIR: join(f.root, 'missing-config') })).code).toBe(75);
    writeFileSync(join(f.envDir, 'ogm-commit.env'), `OGM_BLOCKLIST_FILE=${join(f.root, 'missing-blocklist')}\n`);
    const result = await f.check();
    expect(result.code).toBe(75);
    expect(result.err.join('\n')).toContain('blocklist unavailable');
  });
});

describe('gm publish --check profile terms', () => {
  it('accepts QA role labels in browser instructions and still rejects protected names and addresses', async () => {
    const f = fixture('public');
    const playerEmail = 'qa-player@example.invalid';
    const makerEmail = 'qa-maker@example.invalid';
    const db = new DatabaseSync(join(f.data, 'ogm.sqlite3'));
    const insertUser = db.prepare('INSERT INTO user VALUES (?, ?)');
    const addUser = db.prepare('INSERT INTO allowed_users (email, role, added_by) VALUES (?, ?, ?)');
    insertUser.run('QA Player', playerEmail);
    addUser.run(playerEmail, 'player', 'u-admin:qa:old-run');
    insertUser.run('QA Maker', makerEmail);
    addUser.run(makerEmail, 'maker', 'u-admin');
    db.prepare('INSERT INTO qa_users VALUES (?)').run(makerEmail);

    const notes = join(f.game, 'docs', 'acceptance.md');
    const instructions = [
      'Use two isolated browser contexts with the QA Maker and QA Player accounts.',
      'As QA Player, follow the link in the other browser window. On either profile, resume the match.',
    ].join('\n');
    writeFileSync(notes, instructions);
    f.commit();
    try {
      expect(await f.check()).toMatchObject({ code: 0, err: [] });

      writeFileSync(notes, `${instructions}\nAs QA Player, contact Sample Name or ${playerEmail}.`);
      f.commit();
      expect(await f.check()).toMatchObject({
        code: 1,
        err: [
          'games/blobs/docs/acceptance.md: personal information (profile term) at line 3',
          'games/blobs/docs/acceptance.md: personal information (email address) at line 3',
        ],
      });

      insertUser.run('QA Player', 'human-player@example.invalid');
      writeFileSync(notes, instructions);
      f.commit();
      expect(await f.check()).toMatchObject({
        code: 1,
        err: [
          'games/blobs/docs/acceptance.md: personal information (profile term) at line 1',
          'games/blobs/docs/acceptance.md: personal information (profile term) at line 2',
        ],
      });
    } finally {
      db.close();
    }
  });
});

describe('gm publish --check policy inputs', () => {
  it('retries when an unavailable blocklist is hidden beyond the verdict limit', async () => {
    const f = fixture('public');
    for (let i = 0; i < 51; i += 1) writeFileSync(join(f.game, 'docs', `bad-${i}.unknown`), Buffer.from([0]));
    f.commit();
    writeFileSync(join(f.envDir, 'ogm-commit.env'), `OGM_BLOCKLIST_FILE=${join(f.root, 'missing-blocklist')}\n`);
    const result = await f.check();
    expect(result.code).toBe(75);
    expect(result.err.join('\n')).toContain('blocklist unavailable');
  });

  it('requires verified visibility and applies public rules when the repository is public', async () => {
    const f = fixture();
    writeFileSync(join(f.game, 'docs', 'source.map'), '{}');
    f.commit();
    const unverified = await f.check([], {}, null);
    expect(unverified.code).toBe(75);
    expect(unverified.err.join('\n')).toContain('repository visibility unavailable');
    expect((await f.check([], {}, 'private')).code).toBe(0);
    expect((await f.check([], {}, 'public')).code).toBe(1);
  });

  it('rejects visibility flags when not in check-only mode', async () => {
    const f = fixture();
    const result = await gm(['publish', 'blobs', '--repo-visibility', 'private'], { cwd: f.repo, home: f.root });
    expect(result.code).not.toBe(0);
    expect(result.err.join('\n')).toContain('use --repo-visibility with --check');
  });

  it('does not downgrade a registered public game or check another repository', async () => {
    const f = fixture('public');
    writeFileSync(join(f.game, 'docs', 'source.map'), '{}');
    f.commit();
    expect((await f.check([], {}, 'private')).code).toBe(1);
    git(f.repo, 'remote', 'set-url', 'origin', 'https://github.com/other/games.git');
    expect((await f.check()).code).toBe(75);
  });
});

describe('gm publish --check commit policy', () => {
  it('uses quoted commit-service configuration rather than the caller blocklist', async () => {
    const f = fixture();
    const bytes = 'not redistributable';
    const blocklist = join(f.data, 'policy list.txt');
    writeFileSync(join(f.game, 'docs', 'blocked.txt'), bytes);
    writeFileSync(blocklist, createHash('sha256').update(bytes).digest('hex'));
    writeFileSync(join(f.envDir, 'ogm-commit.env'), `OGM_BLOCKLIST_FILE='${blocklist}'\n`);
    f.commit();
    const result = await f.check([], { OGM_BLOCKLIST_FILE: join(f.data, 'blocklist.txt') });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('file matches a non-redistributable asset');
  });

  it('uses the commit data directory default instead of the caller blocklist', async () => {
    const f = fixture();
    const bytes = 'not redistributable';
    writeFileSync(join(f.game, 'docs', 'blocked.txt'), bytes);
    writeFileSync(join(f.data, 'blocklist.txt'), createHash('sha256').update(bytes).digest('hex'));
    const empty = join(f.data, 'caller-blocklist.txt');
    writeFileSync(empty, '');
    f.commit();
    const result = await f.check([], { OGM_BLOCKLIST_FILE: empty });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('file matches a non-redistributable asset');
  });

  it('preserves hash characters in unquoted systemd values and rejects unsupported escapes', async () => {
    const f = fixture();
    const bytes = 'not redistributable';
    const blocklist = join(f.data, 'blocklist#private');
    writeFileSync(join(f.game, 'docs', 'blocked.txt'), bytes);
    writeFileSync(blocklist, createHash('sha256').update(bytes).digest('hex'));
    writeFileSync(join(f.envDir, 'ogm-commit.env'), `OTHER_VALUE=O'Brien\nOGM_BLOCKLIST_FILE=${blocklist}\n`);
    f.commit();
    expect((await f.check()).code).toBe(1);
    writeFileSync(join(f.envDir, 'ogm-commit.env'), `OGM_BLOCKLIST_FILE=${f.data}/policy\\ list\n`);
    expect((await f.check()).code).toBe(75);
  });

  it('checks the effective first origin URL including Git aliases', async () => {
    const f = fixture();
    f.commit();
    git(f.repo, 'config', 'url.https://github.com/.insteadOf', 'gh:');
    git(f.repo, 'remote', 'set-url', 'origin', 'gh:owner/games');
    expect((await f.check()).code).toBe(0);
    git(f.repo, 'config', '--add', 'remote.origin.url', 'https://github.com/other/games.git');
    expect((await f.check()).code).toBe(0);
    git(f.repo, 'config', '--unset-all', 'remote.origin.url');
    git(f.repo, 'config', '--add', 'remote.origin.url', 'https://github.com/other/games.git');
    git(f.repo, 'config', '--add', 'remote.origin.url', 'https://github.com/owner/games.git');
    expect((await f.check()).code).toBe(75);
  });

  it('ignores inherited Git routing when checking the origin and tree', async () => {
    const f = fixture();
    f.commit();
    const other = join(f.root, 'other');
    mkdirSync(other);
    git(other, 'init', '-q');
    git(other, 'remote', 'add', 'origin', 'https://github.com/owner/games.git');
    git(f.repo, 'remote', 'set-url', 'origin', 'https://github.com/other/games.git');
    vi.stubEnv('GIT_DIR', join(other, '.git'));
    expect((await f.check()).code).toBe(75);
  });

  it('retries a missing private blocklist', async () => {
    const f = fixture();
    f.commit();
    writeFileSync(join(f.envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${join(f.root, 'missing')}\n`);
    for (const args of [[], ['--json']]) {
      const result = await f.check(args);
      expect(result.code).toBe(75);
      expect(result.out).toEqual([]);
      expect(result.err.join('\n')).toContain('blocklist unavailable');
    }
  });

  it.each(['{', '{}'])('reports malformed lock %s as a release refusal', async (lock) => {
    const f = fixture();
    writeFileSync(join(f.game, 'assets.lock.json'), lock);
    f.commit();
    const result = await f.check();
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain(`gate error: ${lock === '{' ? 'SyntaxError' : 'BoundaryInputError'}`);
  });
});
