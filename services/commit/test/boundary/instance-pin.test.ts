import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { corePinRecord, writeCorePinRecord } from '@ogm/game-repo-template/core-pin-record';
import { hostPinRecord, writePinRecord } from '@ogm/game-repo-template/host-pin-record';
import { INSTANCE_PIN } from '@ogm/game-repo-template/instance-pin-record';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';

import { BoundaryChecker } from '../../src/boundary/checker.js';
import { checkLocalBoundary } from '../../src/boundary/local.js';
import { RealBoundaryGate } from '../../src/publish-gate/gate.js';
import { contextWith } from '../helpers.js';
import { committedGitTree, committedPullRequest, readGit } from '../publish-gate/git-tree-fixture.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const NAME = '@gm/pack-example';
const SHA = '7d3a'.repeat(10);
const NEXT = '1be9'.repeat(10);
const CORE = '4f1c'.repeat(10);
const CORE_SDK = `vendor/core/${CORE.slice(0, 12)}/gm-sdk.tgz`;
const CORE_COPY = `vendor/core/${CORE.slice(0, 12)}/gm-pack-example.tgz`;
const integrityOf = (content: string | Buffer) => `sha512-${createHash('sha512').update(content).digest('base64')}`;
const bytes = (text: string) => Buffer.from(`\0${text}`.padEnd(33 * 1024));

function vendored(sha: string, build = 'main') {
  const path = `vendor/instance/${sha.slice(0, 12)}/gm-pack-example.tgz`;
  const content = bytes(`${NAME} ${build} ${sha}`);
  const packages = { [NAME]: { file: path, integrity: integrityOf(content) } };
  const pin = `${JSON.stringify({ v: 1, instance: { sha, packages } }, null, 2)}\n`;
  return {
    sha,
    path,
    content,
    files: [
      { path: INSTANCE_PIN.path, content: pin },
      { path, content },
    ],
  };
}
type Vendored = ReturnType<typeof vendored>;

const archive = (path: string, content: Buffer) => ({
  resolution: { integrity: integrityOf(content), tarball: `file:${path}` },
});
const coreFiles = [
  {
    path: 'vendor/core.json',
    content: JSON.stringify({
      ...{ v: 1, core: { sha: CORE, packages: { '@gm/sdk': { file: CORE_SDK }, [NAME]: { file: CORE_COPY } } } },
    }),
  },
  { path: CORE_SDK, content: bytes('sdk') },
  { path: CORE_COPY, content: bytes('the copy core still has') },
];

/** `shared`: games/alpha beside another game, with core outside both. `root`: a game that owns its repository. */
function fixture(layout: 'shared' | 'root') {
  const root = mkdtempSync(join(tmpdir(), 'instance-pin-'));
  roots.push(root);
  const checkout = join(root, 'repo');
  const gamePath = layout === 'shared' ? 'games/alpha' : '';
  const prefix = gamePath && `${gamePath}/`;
  const [corePins, instancePins] = [join(root, 'core-pins'), join(root, 'instance-pins')];
  const blocklistFile = join(root, 'blocklist.txt');
  writeFileSync(blocklistFile, '');
  const write = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    writeFileSync(join(checkout, path), content);
  };
  const git = (...args: string[]) =>
    readGit(checkout, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args)
      .toString()
      .trim();
  const commit = () => {
    git('add', '-A');
    git('commit', '-qm', 'fixture', '--allow-empty');
    return git('rev-parse', 'HEAD');
  };
  const up = layout === 'shared' ? '../../' : '';
  /** The manifest and lockfile for the example package from core's archive, or from the instance's. */
  const install = (instance?: Vendored, overrides?: Record<string, string>) => {
    const example = instance ? `${prefix}${instance.path}` : CORE_COPY;
    const spec = {
      '@gm/sdk': `file:${up}${CORE_SDK}`,
      [NAME]: instance ? `file:${instance.path}` : `file:${up}${CORE_COPY}`,
    };
    const at = { '@gm/sdk': CORE_SDK, [NAME]: example };
    const importer = {
      dependencies: Object.fromEntries(
        Object.entries(spec).map(([name, specifier]) => [
          name,
          { specifier, version: `file:${at[name as '@gm/sdk']}` },
        ]),
      ),
    };
    const own = { '@gm/sdk': `file:${CORE_SDK}`, ...(instance ? {} : { [NAME]: `file:${CORE_COPY}` }) };
    const content = instance?.content ?? coreFiles[2]!.content;
    rmSync(join(checkout, prefix, 'vendor/instance'), { recursive: true, force: true });
    rmSync(join(checkout, prefix, 'vendor/instance.json'), { force: true });
    for (const file of instance?.files ?? []) write(prefix + file.path, file.content);
    write(`${prefix}package.json`, JSON.stringify({ dependencies: spec }));
    write(
      'pnpm-lock.yaml',
      stringify({
        lockfileVersion: '9.0',
        overrides: overrides ?? (layout === 'root' ? own : { '@gm/sdk@1': `file:${CORE_SDK}` }),
        importers: layout === 'root' ? { '.': importer } : { [gamePath]: importer, 'games/beta': {} },
        packages: {
          [`@gm/sdk@file:${CORE_SDK}`]: archive(CORE_SDK, bytes('sdk')),
          [`${NAME}@file:${example}`]: archive(example, content as Buffer),
        },
        snapshots: { [`@gm/sdk@file:${CORE_SDK}`]: {}, [`${NAME}@file:${example}`]: {} },
      }),
    );
    return commit();
  };
  for (const { path, content } of coreFiles) write(path, content);
  write(`${prefix}gm.manifest.json`, '{}\n');
  write(`${prefix}assets.lock.json`, JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [] }));
  git('init', '-q');
  writeCorePinRecord(corePins, corePinRecord(CORE, coreFiles));
  const record = ({ sha, files }: Vendored) =>
    writePinRecord(INSTANCE_PIN, instancePins, hostPinRecord(INSTANCE_PIN, sha, files));

  const evidence = { corePins, instancePins, registryFetch: vi.fn<typeof fetch>() };
  const services = (request: ReturnType<typeof committedGitTree>['request']) => ({
    app: contextWith(request).app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
    ...evidence,
  });
  const release = async (visibility: 'private' | 'public' = 'private') => {
    const { sha, request } = committedGitTree(checkout, 'HEAD');
    const repository = { owner: 'owner', name: 'repo', visibility };
    const hosted = await new RealBoundaryGate(services(request)).evaluate({
      ...{ kind: 'release', gameId: 'g_alpha', repository, sha, gamePath },
    });
    const local = await checkLocalBoundary({
      ...{ checkout, ref: sha, gamePath, visibility, blocklistFile, profileNames: [], ...evidence },
    });
    expect(local.verdict).toEqual(hosted);
    return hosted;
  };
  const pull = async (base: string) => {
    const { headSha, request, calls } = committedPullRequest(checkout, base, 'HEAD');
    await new BoundaryChecker(services(request)).check({
      repository: { owner: 'owner', name: 'repo', visibility: 'private' },
      pull: { number: 1, draft: false, headSha },
      games: [{ gameId: 'g_alpha', path: gamePath }],
    });
    return calls
      .filter(({ route }) => route.startsWith('POST') && route.endsWith('/check-runs'))
      .map(({ parameters }) => ({ conclusion: parameters.conclusion, text: JSON.stringify(parameters.output) }));
  };
  return { checkout, prefix, write, commit, install, record, release, pull, services, gamePath };
}
type Fixture = ReturnType<typeof fixture>;

const example = vendored(SHA);
const offByOne = Buffer.from(example.content);
offByOne[offByOne.length - 1]! ^= 1;

const attacks: [string, (game: Fixture) => void, RegExp][] = [
  [
    'an archive one byte off',
    ({ write, prefix }) => write(prefix + example.path, offByOne),
    /gm-pack-example\.tgz does not match the host build of instance 7d3a7d3a7d3a/u,
  ],
  [
    'a forgery whose archive, pin and lock agree with each other',
    ({ install }) => void install(vendored(SHA, 'forged')),
    /this host has not built this instance pin/u,
  ],
  [
    'another archive beside the recorded one',
    ({ write, prefix }) => write(`${prefix}${dirname(example.path)}/gm-pack-other.tgz`, example.content),
    /gm-pack-other\.tgz is not in the host build/u,
  ],
  [
    'a note in the vendored folder',
    ({ write, prefix }) => write(`${prefix}vendor/instance/notes.txt`, 'note'),
    /notes\.txt is not in the host build/u,
  ],
  [
    'the recorded archive in another folder',
    ({ write, prefix }) => write(`${prefix}lib/gm-pack-example.tgz`, example.content),
    /file type not allowed in a game repository/u,
  ],
  [
    'a missing archive',
    ({ checkout, prefix }) => rmSync(join(checkout, prefix, example.path)),
    /gm-pack-example\.tgz from the host build .* is missing/u,
  ],
  [
    'archives without their pin file',
    ({ checkout, prefix }) => rmSync(join(checkout, prefix, INSTANCE_PIN.path)),
    /this host has not built this instance pin/u,
  ],
  [
    'a link in place of the archive',
    ({ checkout, prefix }) => {
      rmSync(join(checkout, prefix, example.path));
      symlinkSync('../../instance.json', join(checkout, prefix, example.path));
    },
    /gm-pack-example\.tgz must be a regular file/u,
  ],
  [
    'a link in place of the folder',
    ({ checkout, prefix }) => {
      rmSync(join(checkout, prefix, 'vendor/instance'), { recursive: true });
      symlinkSync('../src', join(checkout, prefix, 'vendor/instance'));
    },
    /is not in the host build of instance/u,
  ],
];

describe.each(['shared', 'root'] as const)('a game that vendors instance packages (%s layout)', (layout) => {
  it('is released and merged only with the bytes this host recorded', async () => {
    const game = fixture(layout);
    const before = game.install();
    game.install(example);
    const refused = {
      ...{ code: 'rights', path: `${game.prefix}vendor/instance.json` },
      detail: expect.stringContaining('gm games instance-pin') as string,
    };
    expect((await game.release()).reasons).toContainEqual(refused);
    expect(await game.pull(before)).toMatchObject([{ conclusion: 'failure' }]);
    game.record(example);
    expect(await game.release()).toEqual({ allowed: true, reasons: [] });
    expect(await game.pull(before)).toMatchObject([{ conclusion: 'success' }]);
  });

  it('moves to another recorded commit', async () => {
    const game = fixture(layout);
    const before = game.install(example);
    const next = vendored(NEXT);
    game.install(next);
    game.record(example);
    expect(await game.pull(before)).toMatchObject([{ conclusion: 'failure' }]);
    game.record(next);
    expect(await game.pull(before)).toMatchObject([{ conclusion: 'success' }]);
  });

  it.each(attacks)('refuses %s, in a release and in a pull request', async (_name, attack, reason) => {
    const game = fixture(layout);
    game.record(example);
    const before = game.install(example);
    attack(game);
    game.commit();
    const { allowed, reasons } = await game.release();
    expect(allowed).toBe(false);
    expect(reasons.map(({ detail }) => detail).join('\n')).toMatch(reason);
    expect(await game.pull(before)).toEqual([{ conclusion: 'failure', text: expect.stringMatching(reason) as string }]);
  });

  it('keeps the packages of a private repository out of a public one', async () => {
    const game = fixture(layout);
    game.record(example);
    game.install(example);
    expect((await game.release('public')).reasons.map(({ detail }) => detail)).toContain(
      'a public repository cannot hold packages of the private instance repository',
    );
  });

  it('refuses a service write, which carries no host evidence', async () => {
    const game = fixture(layout);
    game.record(example);
    game.install(example);
    const { headSha: sha, request } = committedPullRequest(game.checkout, 'HEAD', 'HEAD');
    const verdict = await new RealBoundaryGate(game.services(request)).evaluate({
      kind: 'update_asset_allowlist',
      gameId: 'g_alpha',
      repository: { owner: 'owner', name: 'repo', visibility: 'private' },
      ...{ sha, gamePath: game.gamePath },
      files: [{ path: `${game.prefix}vendor/instance.json`, content: String(example.files[0]!.content) }],
    });
    expect(verdict.reasons).toContainEqual({
      ...{ code: 'rights', path: `${game.prefix}vendor/instance.json` },
      detail: 'the vendored instance was not verified by the host',
    });
  });
});

it('does not let one game change another game through a shared lockfile', async () => {
  const game = fixture('shared');
  game.record(example);
  const before = game.install();
  game.install(example, { '@gm/sdk@1': `file:games/alpha/${example.path}` });
  expect(await game.pull(before)).toMatchObject([{ conclusion: 'failure' }]);
});

it('does not accept the instance record for another game folder', async () => {
  const game = fixture('shared');
  game.record(example);
  game.install(example);
  for (const { path, content } of example.files) game.write(`games/beta/${path}`, content);
  const before = readGit(game.checkout, 'rev-parse', 'HEAD').toString().trim();
  game.commit();
  expect(await game.pull(before)).toMatchObject([{ conclusion: 'failure' }]);
});

it('reads an instance package only in its own folder, never as core', async () => {
  const game = fixture('root');
  game.record(example);
  game.install(example);
  game.write(CORE_COPY, example.content);
  game.commit();
  expect((await game.release()).reasons.map(({ detail }) => detail).join()).toMatch(
    /does not match the host build of core/u,
  );
});

it.each(['shared', 'root'] as const)('ties an archive to the package it holds (%s layout)', async (layout) => {
  const game = fixture(layout);
  game.record(example);
  const before = game.install();
  game.install(example);
  const lock = readFileSync(join(game.checkout, 'pnpm-lock.yaml'), 'utf8');
  const manifest = join(game.checkout, game.prefix, 'package.json');
  /* The recorded archive under the engine's name, in the manifest and in the lockfile. */
  const { dependencies } = JSON.parse(readFileSync(manifest, 'utf8')) as { dependencies: Record<string, string> };
  const engine = { dependencies: { '@gm/sdk': dependencies[NAME] } };
  game.write(`${game.prefix}package.json`, JSON.stringify(engine));
  const file = `file:${game.prefix}${example.path}`;
  const parsed = parse(lock) as { importers: Record<string, unknown>; packages: Record<string, unknown> };
  parsed.importers[game.gamePath || '.'] = {
    dependencies: { '@gm/sdk': { specifier: dependencies[NAME], version: file } },
  };
  parsed.packages = { [`@gm/sdk@${file}`]: parsed.packages[`${NAME}@${file}`] };
  game.write('pnpm-lock.yaml', stringify({ ...parsed, snapshots: { [`@gm/sdk@${file}`]: {} } }));
  game.commit();
  expect(await game.pull(before)).toMatchObject([{ conclusion: 'failure' }]);
});
