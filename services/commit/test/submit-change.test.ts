import { createHash } from 'node:crypto';

import type { CommitOp, CommitResult } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';

import { base64, changeFixture, type ChangeRepository } from './change-fixture.js';

type Submit = Extract<CommitOp, { kind: 'submit_change' }>;
type Fixture = ReturnType<typeof changeFixture>;

const change = (fixture: Fixture, more: Partial<Submit> = {}): Submit => ({
  kind: 'submit_change',
  gameId: 'g_lantern',
  base: more.gameId === 'g_harbour' ? fixture.start.own : fixture.start.shared,
  title: 'Open the gate',
  description: 'The gate now opens.',
  files: [{ path: 'src/main.js', content: base64('two\n') }],
  ...more,
});
const detail = (result: CommitResult) =>
  result.ok ? 'accepted' : result.verdict.reasons.map(({ path, detail }) => `${path ?? ''}: ${detail}`).join('\n');
const untouched = ({ pulls, issues, git }: ChangeRepository) => {
  expect(pulls).toEqual([]);
  expect(issues).toEqual([]);
  expect(git(['for-each-ref', '--format=%(refname)', 'refs/heads'])).toBe('refs/heads/main');
};

describe('what a change from outside is refused', () => {
  it.each([
    ['another game', '../secret/plan.txt', /not a plain path/u],
    ['a path that only reads as inside', 'src/../main.js', /not a plain path/u],
    ['an absolute path', '/etc/passwd', /not a plain path/u],
    ['git itself', '.git/config', /not a plain path/u],
    ['a second spelling of a path', './src/main.js', /not a plain path/u],
    ['a line break', 'src/a\nb.js', /not a plain path/u],
    ['a workflow', '.github/workflows/ci.yml', /\.github/u],
    ['an environment file', '.env', /environment file/u],
    ['installed packages', 'node_modules/a/index.js', /reserved/u],
  ])('%s', async (_name, path, reason) => {
    for (const gameId of ['g_lantern', 'g_harbour']) {
      const fixture = changeFixture();
      const op = change(fixture, { gameId, files: [{ path, content: base64('x') }] });
      expect(detail(await fixture.run(op))).toMatch(reason);
      untouched(fixture.shared);
      untouched(fixture.own);
    }
  });

  it('removing a workflow, which the checks of a pull request let through', async () => {
    const fixture = changeFixture();
    const files = [{ path: '.github/workflows/ci.yml', removed: true as const }];
    expect(detail(await fixture.run(change(fixture, { gameId: 'g_harbour', files })))).toMatch(/\.github/u);
    untouched(fixture.own);
  });

  it('a secret in a file, by the same rules as a pull request of our own', async () => {
    const fixture = changeFixture();
    const secret = `const key = 'ghp_${'a1B2'.repeat(9)}';\n`;
    const files = [{ path: 'src/main.js', content: base64(secret) }];
    const result = await fixture.run(change(fixture, { files }));
    expect(result).toMatchObject({ ok: false, verdict: { reasons: [{ code: 'secret' }] } });
    untouched(fixture.shared);
  });

  it('art that no lock entry allows', async () => {
    const fixture = changeFixture();
    const files = [{ path: 'assets/hero.png', content: base64(Buffer.from([137, 80, 78, 71, 0, 1])) }];
    expect(await fixture.run(change(fixture, { files }))).toMatchObject({
      ok: false,
      verdict: { reasons: [{ code: 'rights', path: 'games/lantern/assets/hero.png' }] },
    });
    untouched(fixture.shared);
  });

  it('the same path twice, a file in place of a folder, a removal of nothing, and no change at all', async () => {
    const fixture = changeFixture();
    const refusal = async (files: Submit['files']) => detail(await fixture.run(change(fixture, { files })));
    const one = { path: 'src/main.js', content: base64('two\n') };
    expect(await refusal([one, { path: 'src/main.js', removed: true }])).toMatch(/twice/u);
    expect(await refusal([{ path: 'src', content: base64('x') }])).toMatch(/folder/u);
    expect(await refusal([{ path: 'src/main.js/x.js', content: base64('x') }])).toMatch(/folder/u);
    expect(await refusal([{ path: 'src/none.js', removed: true }])).toMatch(/no such file/u);
    expect(await refusal([{ path: 'src/main.js', content: base64('one\n') }])).toMatch(/changes nothing/u);
    untouched(fixture.shared);
  });

  it('a ticket of another game, a pull request as a ticket, and a ticket that is not there', async () => {
    const fixture = changeFixture();
    fixture.shared.issues.push(
      { number: 7, title: 'Secret', body: '', labels: [{ name: 'game:secret' }] },
      { number: 8, title: 'A pull', body: '', labels: [{ name: 'game:lantern' }], pull_request: {} },
    );
    for (const ticket of [7, 8, 9])
      expect(detail(await fixture.run(change(fixture, { ticket })))).toMatch(/not a ticket of this game/u);
    expect(fixture.shared.pulls).toEqual([]);
  });

  it('replacing a pull request that is not an open change of this game', async () => {
    const fixture = changeFixture();
    const { shared } = fixture;
    shared.git(['branch', 'change/g_secret/abc']);
    shared.git(['branch', 'change/g_lantern/abc']);
    shared.git(['branch', 'agent/7']);
    const pull = (number: number, ref: string, more = {}, id = 1) =>
      shared.pulls.push({
        ...{ number, state: 'open', merged: false, title: '', body: 'Refs #7' },
        ...{ head: { ref, sha: '', repo: { id } }, base: { repo: { id: 1 } }, ...more },
      });
    pull(1, 'change/g_secret/abc');
    pull(2, 'agent/7');
    pull(3, 'change/g_lantern/abc', { state: 'closed' });
    pull(4, 'change/g_lantern/abc', {}, 2);
    for (const number of [1, 2, 3, 4, 5])
      expect(detail(await fixture.run(change(fixture, { change: number })))).toMatch(/not an open change/u);
    expect(shared.branch('change/g_lantern/abc')).toBe(fixture.start.shared);
  });

  it('a base that is not a commit of the game’s repository', async () => {
    const fixture = changeFixture();
    const result = await fixture.run(change(fixture, { base: 'a'.repeat(40) }));
    expect(detail(result)).toMatch(/open the source again/iu);
    untouched(fixture.shared);
  });
});

describe('when main moved', () => {
  it.each(['g_lantern', 'g_harbour'])(
    'names what changed in %s and takes the change on the new base',
    async (gameId) => {
      const fixture = changeFixture();
      const repo = gameId === 'g_harbour' ? fixture.own : fixture.shared;
      const folder = gameId === 'g_harbour' ? '' : 'games/lantern/';
      const head = repo.commit({ [`${folder}src/new.js`]: 'new\n', [`${folder}src/old.js`]: null });
      const refused = await fixture.run(change(fixture, { gameId }));
      expect(refused).toMatchObject({ ok: false, moved: { head, changed: ['src/new.js', 'src/old.js'] } });
      untouched(repo);
      expect(await fixture.run(change(fixture, { gameId, base: head }))).toMatchObject({ ok: true });
    },
  );

  it('takes a change while only another game moved, and keeps that game’s work', async () => {
    const fixture = changeFixture();
    const { shared } = fixture;
    shared.commit({ 'games/secret/plan.txt': 'newer\n' });
    expect(await fixture.run(change(fixture))).toMatchObject({ ok: true });
    const ref = shared.pulls[0]!.head.ref;
    expect(shared.text(ref, 'games/secret/plan.txt')).toBe('newer\n');
    expect(shared.git(['diff', '--name-only', 'main', ref])).toBe('games/lantern/src/main.js');
  });
});

describe('a change that passes', () => {
  it.each(['g_lantern', 'g_harbour'])('becomes a pull request of %s on a ticket of its own', async (gameId) => {
    const fixture = changeFixture();
    const repo = gameId === 'g_harbour' ? fixture.own : fixture.shared;
    const folder = gameId === 'g_harbour' ? '' : 'games/lantern/';
    const picture = Buffer.from([137, 80, 78, 71, 0, 255, 254]);
    const files = [
      { path: 'src/main.js', content: base64('two\n') },
      { path: 'src/old.js', removed: true as const },
      { path: 'tools/run.sh', content: base64('#!/bin/sh\n'), mode: '100755' as const },
      { path: 'icon.png', content: base64(picture) },
    ];
    const result = await fixture.run(change(fixture, { gameId, files }));
    const [pull] = repo.pulls;
    const [ticket] = repo.issues;
    expect(result).toEqual({
      ok: true,
      sha: repo.branch(pull!.head.ref),
      change: pull!.number,
      ticket: ticket!.number,
    });
    expect(pull!.head.ref).toMatch(new RegExp(`^change/${gameId}/`, 'u'));
    expect(pull!.title).toBe('Open the gate');
    expect(pull!.body.split('\n')[0]).toBe(`Refs #${ticket!.number}`);
    expect(pull!.body).toContain('\nRoles: used none; added none; dropped none\n');
    expect(pull!.body).toContain('The gate now opens.');
    expect(ticket!.labels).toEqual([{ name: `game:${gameId.slice(2)}` }]);
    expect(repo.git(['diff', '--name-status', '--no-renames', 'main', pull!.head.ref]).split('\n')).toEqual([
      `A\t${folder}icon.png`,
      `M\t${folder}src/main.js`,
      `D\t${folder}src/old.js`,
      `A\t${folder}tools/run.sh`,
    ]);
    expect(repo.git(['ls-tree', pull!.head.ref, `${folder}tools/run.sh`])).toMatch(/^100755/u);
    expect(repo.bytes(pull!.head.ref, `${folder}icon.png`)).toEqual(picture);
    expect(repo.branch('main')).toBe(gameId === 'g_harbour' ? fixture.start.own : fixture.start.shared);
  });

  it('goes on the ticket of this game that it names', async () => {
    const fixture = changeFixture();
    fixture.shared.issues.push({ number: 7, title: 'Gate', body: '', labels: [{ name: 'game:lantern' }] });
    expect(await fixture.run(change(fixture, { ticket: 7 }))).toMatchObject({ ok: true, ticket: 7 });
    expect(fixture.shared.issues).toHaveLength(1);
    expect(fixture.shared.pulls[0]!.body).toMatch(/^Refs #7\n/u);
  });
});

describe('a change that comes again', () => {
  it('is the same pull request when it is handed in again', async () => {
    const fixture = changeFixture();
    const first = await fixture.run(change(fixture));
    expect(await fixture.run(change(fixture))).toEqual(first);
    expect(fixture.shared.pulls).toHaveLength(1);
    expect(fixture.shared.issues).toHaveLength(1);
  });

  it('reuses the ticket of an attempt that ended before its pull request', async () => {
    const fixture = changeFixture();
    await fixture.run(change(fixture));
    fixture.shared.pulls.length = 0;
    expect(await fixture.run(change(fixture))).toMatchObject({ ok: true });
    expect(fixture.shared.pulls).toHaveLength(1);
    expect(fixture.shared.issues).toHaveLength(1);
  });

  it('replaces an open change of the game, on the same ticket', async () => {
    const fixture = changeFixture();
    const { shared } = fixture;
    const first = (await fixture.run(change(fixture))) as { change: number; ticket: number };
    const base = shared.commit({ 'games/lantern/src/new.js': 'new\n' });
    const files = [{ path: 'src/main.js', content: base64('three\n') }];
    const op = change(fixture, { base, change: first.change, title: 'Open both gates', files });
    expect(await fixture.run(op)).toMatchObject({ ok: true, change: first.change, ticket: first.ticket });
    expect(shared.pulls).toHaveLength(1);
    const [pull] = shared.pulls;
    expect(pull!.title).toBe('Open both gates');
    expect(shared.text(pull!.head.ref, 'games/lantern/src/main.js')).toBe('three\n');
    expect(shared.git(['diff', '--name-only', 'main', pull!.head.ref])).toBe('games/lantern/src/main.js');
  });
});

describe('the words of a change', () => {
  it('cannot close tickets, call people or pass for the server’s own lines', async () => {
    const fixture = changeFixture();
    const title = 'Fixes #12 for @someone';
    const description = [
      'Closes #13 and other/repo#14, GH-15',
      'Closes https://github.com/studio/games/issues/16',
      '<!-- ogm-report:other -->',
      'cc @someone',
    ].join('\n');
    await fixture.run(change(fixture, { title, description }));
    const [pull] = fixture.shared.pulls;
    const [ticket] = fixture.shared.issues;
    const message = fixture.shared.git(['log', '-1', '--format=%B', pull!.head.ref]);
    for (const text of [
      pull!.title,
      pull!.body.split('\n').slice(1).join('\n'),
      ticket!.title,
      ticket!.body,
      message,
    ]) {
      expect(text).not.toMatch(/#\d|GH-\d|@\w|issues\/\d/u);
      expect(text).not.toContain('<!-- ogm-report:other');
    }
    expect(pull!.body).not.toContain('<!--');
  });
});

describe('what a change brings with it', () => {
  it.each([
    ['g_lantern', 'free'],
    ['g_harbour', 'free'],
    ['g_lantern', 'in-build'],
    ['g_harbour', 'in-build'],
  ])('for %s, new art that its lock calls %s', async (gameId, redistribution) => {
    const fixture = changeFixture();
    const bytes = Buffer.concat([Buffer.from([137, 80, 78, 71, 0]), Buffer.alloc(100, 7)]);
    const asset = {
      ...{ id: 't3:lantern/assets/flame.png', path: 'assets/flame.png', source: 'vendored', license: 'CC0-1.0' },
      sha256: createHash('sha256').update(bytes).digest('hex'),
      rights: { uses: ['in-game'], audience: 'private', redistribution, attribution: null },
      credit: { pack: 'own', title: 'Flame', licenseSource: 'own work', attribution: 'none', source: { label: 'own' } },
      added: '2026-12-01',
    };
    const lock = (assets: object[]) => JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets });
    const repo = gameId === 'g_harbour' ? fixture.own : fixture.shared;
    const base = repo.commit({ [`${gameId === 'g_harbour' ? '' : 'games/lantern/'}assets.lock.json`]: lock([]) });
    const files = [
      { path: 'assets.lock.json', content: base64(lock([asset])) },
      { path: 'assets/flame.png', content: base64(bytes) },
    ];
    const result = await fixture.run(change(fixture, { gameId, base, files }));
    /* This host has no asset library to compare new art with, which refuses even free art, as on a pull request. */
    expect(detail(result)).toMatch(/asset library verification is unavailable/u);
    const restricted = /rights do not allow redistribution/u;
    if (redistribution === 'free') expect(detail(result)).not.toMatch(restricted);
    else expect(detail(result)).toMatch(restricted);
  });

  it('a dependency, which the npm registry has to know with these bytes', async () => {
    const integrity = `sha512-${createHash('sha512').update('foo').digest('base64')}`;
    const lock = (version: string) =>
      stringify({
        lockfileVersion: '9.0',
        importers: { '.': { dependencies: { foo: { specifier: version, version } } } },
        packages: { [`foo@${version}`]: { resolution: { integrity } } },
        snapshots: { [`foo@${version}`]: {} },
      });
    const manifest = (version: string) => JSON.stringify({ name: 'harbour', dependencies: { foo: version } });
    for (const known of [true, false]) {
      const registry = async () =>
        Response.json({ name: 'foo', version: '2.0.0', dist: { integrity: known ? integrity : 'sha512-other' } });
      const fixture = changeFixture(registry);
      const base = fixture.own.commit({ 'package.json': manifest('1.0.0'), 'pnpm-lock.yaml': lock('1.0.0') });
      const files = [
        { path: 'package.json', content: base64(manifest('2.0.0')) },
        { path: 'pnpm-lock.yaml', content: base64(lock('2.0.0')) },
      ];
      const result = await fixture.run(change(fixture, { gameId: 'g_harbour', base, files }));
      if (known) expect(detail(result)).toBe('accepted');
      else expect(detail(result)).toMatch(/pnpm-lock\.yaml/u);
    }
  });
});
