import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NodeIO } from '@gltf-transform/core';
import type { AssetsLock } from '@ogm/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureAssetInventory } from '../../../scripts/test/fixture-asset-inventory.js';
import type { GmContext } from '../src/command.js';
import { blobId } from '../src/commands/look/check.js';
import { captureMetadataPath } from '../src/look/run-provenance.js';
import { sha256 } from '../src/look/scope.js';
import { ledgerRules } from '../src/qa.js';
import { usedInGames } from '../src/used-in.js';
import { preparedLibrary, WALL } from './assets-fixture.js';
import { flat, gm, tempDir } from './helpers.js';
import { fork, MODELS, triangle } from './overlay-fork.js';

/* The browser and the host capture queue; every folder these commands choose is recorded and asserted. */
const seen = vi.hoisted(() => ({
  served: [] as string[],
  outDirs: [] as string[],
  queued: [] as { root: string; serveDir: string }[],
  played: [] as string[],
}));
vi.mock('@ogm/gm-verify', async (original) => ({
  ...(await original<typeof import('@ogm/gm-verify')>()),
  sideBySide: (_inputs: string[], out: string) => writeFileSync(out, 'sheet'),
  serveStatic: async (dir: string) => {
    seen.served.push(dir);
    return { url: 'http://127.0.0.1:1/', close: async () => {} };
  },
  runVerify: async ({ outDir }: { outDir: string }) => {
    seen.outDirs.push(outDir);
    return { report: { verdict: 'pass', renderer: 'test', frames: [] }, reportPath: join(outDir, 'report.json') };
  },
  submitRequest: (root: string, request: { serveDir: string }) => {
    seen.queued.push({ root, serveDir: request.serveDir });
    return root;
  },
  waitForReport: async () => ({ verdict: 'pass', renderer: 'test', frames: [] }),
  acquireSlot: async () => ({ release: () => {} }),
}));
vi.mock('../src/commands/capture/shell.js', async (original) => ({
  ...(await original<typeof import('../src/commands/capture/shell.js')>()),
  runChild: async (_cwd: string, args: string[]) => {
    seen.played.push(...args);
    return { code: 1, signal: null, timedOut: false };
  },
}));

beforeEach(() => {
  for (const list of Object.values(seen)) list.length = 0;
});

const PLACES = ['.', 'ogm', 'game'];
const QUEUE = { GM_VERIFY_QUEUE: '1' };

describe.each(PLACES)('on an overlay fork, from %s', { timeout: 60_000 }, (place) => {
  const start = async () => {
    const game = await fork();
    return { ...game, cwd: join(game.root, place) };
  };

  it('gm check portable reads the overlay manifest', async () => {
    const { cwd } = await start();
    const result = await gm(['check', 'portable', '--profile', 'deck'], { cwd });
    expect(result.out[0]).toBe('portable checks passed for deck');
  });

  it('gm images compose writes the slots beside the overlay manifest', async () => {
    const { root, ogm, cwd } = await start();
    const result = await gm(['images', 'compose'], { cwd });
    expect(result.err).toEqual([]);
    expect(readdirSync(join(ogm, 'public/media/slots')).length).toBeGreaterThan(0);
    expect(existsSync(join(root, 'public'))).toBe(false);
  });

  it('gm look sheet, scope and evidence use the overlay review folder', async () => {
    const { root, ogm, cwd } = await start();
    const still = relative(cwd, join(ogm, 'review/still.png'));
    const sheet = await gm(['look', 'sheet', 'play', '--still', still], { cwd });
    expect(sheet.err).toEqual([]);
    expect(readFileSync(join(ogm, 'look/play.sheet.png'), 'utf8')).toBe('sheet');
    /* The scope reads the sheet just written, then asks for a look at it. */
    const scope = await gm(['look', 'scope', 'add', 'play'], { cwd });
    expect(scope.err.join('\n')).toContain('ogm/look/play.sheet.png');
    const evidence = await gm(['look', 'evidence', '--body', join(root, 'body.md')], { cwd });
    expect(evidence.err).toEqual([]);
    expect(evidence.out).toEqual(['evidence ok: 1 linked files committed']);
  });

  it('gm verify profile and gm qa room read the overlay game', async () => {
    const { cwd } = await start();
    const room = await gm(['qa', 'room', '--local', '--clients', '2', '--link', 'clean', '--start', 'duel'], { cwd });
    expect(room.err.join('\n')).toContain('qa/starts.json is invalid');
    await expect(gm(['verify', 'profile', 'mini'], { cwd })).resolves.toMatchObject({
      err: [expect.stringContaining('lantern requires webgl2, unavailable on mini')],
    });
  });

  it('gm run serves the overlay build and keeps its default output in the overlay', async () => {
    const { ogm, cwd } = await start();
    const result = await gm(['run', '--frames', '0'], { cwd });
    expect(result.err).toEqual([]);
    expect(seen.served).toEqual([join(ogm, 'dist')]);
    await gm(['run', '--frames', '0', '--out', 'mine'], { cwd });
    await gm(['run', '--frames', '0', '--out', 'shots/'], { cwd });
    expect(seen.outDirs).toEqual([join(ogm, 'shots'), join(cwd, 'mine'), join(ogm, 'shots')]);
  });

  it('gm run queues at the fork root, the only place the host reads', async () => {
    const { root, cwd } = await start();
    await gm(['run', '--frames', '0'], { cwd, env: QUEUE });
    expect(seen.queued).toEqual([{ root, serveDir: 'ogm/dist' }]);
  });

  it('gm run --verify-source builds the overlay package and protects its source', async () => {
    const { ogm, cwd } = await start();
    const source = relative(cwd, join(ogm, 'src')) || '.';
    const refused = await gm(['run', '--verify-source', '--out', source], { cwd });
    expect(refused.err.join('\n')).toContain('must be outside build input directories');
    writeFileSync(join(ogm, 'build.cjs'), "require('fs').writeFileSync('dist/index.html', 'rebuilt');");
    execFileSync('git', ['-C', ogm, 'add', '-A']);
    execFileSync('git', ['-C', ogm, '-c', 'user.name=t', '-c', 'user.email=t@t.test', 'commit', '-qm', 'build']);
    await gm(['run', '--verify-source', '--frames', '0'], { cwd });
    expect(readFileSync(join(ogm, 'dist/index.html'), 'utf8')).toBe('rebuilt');
  });
});

it.each(PLACES)(
  'gm look accepts a still the host queue left at the fork root, from %s',
  async (place) => {
    const { root, ogm } = await fork();
    const cwd = join(root, place);
    const write = (path: string, content: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    };
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd: root, encoding: 'utf8' });
    write('.git/info/exclude', '.gm/\n.gm-mock/\nlooks/\nogm/look/\n');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const still = '.gm/verify/run-1/t0.png';
    write(still, 'queued');
    await gm(['look', 'sheet', 'play', '--still', relative(cwd, join(root, still))], { cwd });
    write(
      relative(root, captureMetadataPath(root, join(root, still))),
      JSON.stringify({ source: git('rev-parse', 'HEAD').trim(), blob: blobId(Buffer.from('queued')) }),
    );
    write('looks/ok.look.md', 'VERDICT: pass');
    const refs = [still, 'ogm/look/play.sheet.png'].map((path) => ({
      path,
      blob: blobId(readFileSync(join(root, path))),
    }));
    const answer = { answer: 'looks/ok.look.md', answer_sha256: sha256('VERDICT: pass') };
    write('.gm-mock/looks.jsonl', `${JSON.stringify({ time: 1, ok: true, refs, ...answer })}\n`);
    const added = await gm(['look', 'scope', 'add', 'play', '--still', relative(cwd, join(root, still))], { cwd });
    expect(added.err).toEqual([]);
    expect(existsSync(join(ogm, 'design/look-scope.json'))).toBe(true);
    git('add', '-A');
    git('commit', '-qm', 'scope');
    const checked = await gm(['look', 'check', '--changed', 'origin/main', '--json'], { cwd });
    expect(checked.out.join('\n')).not.toContain('invalid still evidence');
    expect(checked.code, checked.out.join('\n')).toBe(0);
  },
  60_000,
);

it.each(['.', 'ogm'])('gm qa playtest plays the overlay build when given %s', async (named) => {
  const { root, ogm } = await fork();
  const result = await gm(['qa', 'playtest', named], { cwd: root });
  expect(result.err.join('\n')).not.toContain('no gm.manifest.json');
  expect(seen.played.join('\n')).toContain(join(ogm, 'dist'));
});

/** A fork whose own credits and lock folder must stay as upstream left them, with one library asset used. */
async function startAssets(place: string) {
  const game = await fork();
  const library = preparedLibrary();
  await new NodeIO().write(join(library, MODELS, 'wall.glb'), triangle());
  fixtureAssetInventory(library);
  writeFileSync(join(game.root, 'CREDITS.md'), 'upstream credits');
  const cwd = join(game.root, place);
  const env = { OGM_ASSETS_ROOT: library, OGM_BLOB_ROOT: tempDir('overlay-blobs-') };
  const run = async (...args: string[]) => {
    const result = await gm(args, { cwd, env });
    expect(result.err, args.join(' ')).toEqual([]);
    return result;
  };
  const used = () => run('assets', 'use', WALL, '--family', 'chunky-low-poly', '--pov', 'iso');
  const lock = () => JSON.parse(readFileSync(join(game.ogm, 'assets.lock.json'), 'utf8')) as AssetsLock;
  const rootUntouched = () => {
    expect(readFileSync(join(game.root, 'CREDITS.md'), 'utf8')).toBe('upstream credits');
    for (const path of ['assets.lock.json', 'assets.inventory.json', 'assets', 'game/assets.lock.json'])
      expect(existsSync(join(game.root, path)), path).toBe(false);
  };
  const typed = (path: string) => relative(cwd, join(game.root, path));
  const art = (path: string) => {
    mkdirSync(dirname(join(game.root, path)), { recursive: true });
    writeFileSync(join(game.root, path), 'drawn');
    return typed(path);
  };
  return { ...game, library, cwd, env, run, used, lock, rootUntouched, typed, art };
}

describe.each(PLACES)('gm assets on an overlay fork, from %s', { timeout: 60_000 }, (place) => {
  it('use, list, why, unused, used-in, export, inventory, search and check keep the list in ogm/', async () => {
    const { ogm, cwd, run, used, lock, rootUntouched, typed } = await startAssets(place);
    await used();
    expect(lock().assets.map((entry) => entry.id)).toEqual([WALL]);
    expect(readFileSync(join(ogm, 'CREDITS.md'), 'utf8')).toContain('kenney-mini-dungeon');
    expect((await run('assets', 'list')).out.join('\n')).toContain(WALL);
    expect((await run('assets', 'why', WALL)).out.join('\n')).toContain(WALL);
    expect((await run('assets', 'unused')).out.join('\n')).toContain(WALL);
    await run('assets', 'used-in', WALL);
    await run('assets', 'search', 'wall');
    await run('assets', 'inventory');
    expect(existsSync(join(ogm, 'assets.inventory.json'))).toBe(true);
    await run('assets', 'export', '--used', '--out', typed('ogm/used.zip'));
    expect(existsSync(join(ogm, 'used.zip'))).toBe(true);
    const checked = await gm(['check', 'assets'], { cwd });
    expect(checked.out).not.toContain('no assets');
    rootUntouched();
  });

  it('register and vendor record paths from the repository root', async () => {
    const { root, ogm, run, used, lock, rootUntouched, art } = await startAssets(place);
    await used();
    await run('assets', 'register', art('ogm/art/token.png'), '--made-by-agent', '--game', 'lantern');
    const id = 't3:lantern/art/token';
    expect(lock().assets.find((entry) => entry.id === id)).toMatchObject({ path: 'ogm/art/token.png' });
    expect(existsSync(join(ogm, 'art/token.png'))).toBe(false);
    await run('assets', 'inventory');
    execFileSync('git', ['-C', root, 'add', 'ogm/assets.inventory.json']);
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', 'commit', '-qm', 'inventory']);
    await run('assets', 'vendor', id);
    const vendored = lock().assets.find((entry) => entry.id === id)!;
    expect(vendored).toMatchObject({ source: 'vendored', path: 'ogm/assets/lantern/art/token.png' });
    expect(readFileSync(join(root, vendored.path), 'utf8')).toBe('drawn');
    rootUntouched();
  });

  it('register refuses to move an upstream file out of the repository', async () => {
    const { root, cwd, env, used, art, rootUntouched } = await startAssets(place);
    await used();
    const result = await gm(['assets', 'register', art('game/town.png'), '--made-by-agent', '--game', 'lantern'], {
      cwd,
      env,
    });
    expect(result.err.join('\n')).toContain('game/town.png belongs to the upstream project');
    expect(existsSync(join(root, 'game/town.png'))).toBe(true);
    rootUntouched();
  });

  it('variant writes its file and lock entry in ogm/', async () => {
    const { ogm, run, used, lock, rootUntouched } = await startAssets(place);
    await used();
    await run('assets', 'variant', WALL, '--name', 'red', '--recolour', 'steel=#800000', '--game', 'lantern');
    expect(lock().assets.map((entry) => entry.path)).toContain('ogm/assets/model/variants/red.glb');
    expect(existsSync(join(ogm, 'art'))).toBe(false);
    rootUntouched();
  });

  it.each(['audio', 'sprite'])('registers the %s receipt written for the same typed path', async (kind) => {
    const { run, used, lock, rootUntouched, art, typed } = await startAssets(place);
    await used();
    const audio = kind === 'audio';
    const path = audio ? 'ogm/audio/hit.wav' : 'ogm/art/hit.png';
    const file = art(path);
    const receipt = typed('ogm/hit.receipt.json');
    if (audio) await run('assets', 'audio-receipt', file, '--origin', 'assembled', '--out', receipt);
    else await run('sprite-forge', 'receipt', file, '--source', WALL, '--action', 'crop', '--out', receipt);
    await run('assets', 'register', file, '--receipt', receipt, '--game', 'lantern');
    expect(lock().assets.map((entry) => entry.path)).toContain(path);
    rootUntouched();
  });

  it('promote and sprite-forge handoff read the overlay list', async () => {
    const { cwd, env, run, used, art } = await startAssets(place);
    await used();
    await run('assets', 'register', art('ogm/art/token.png'), '--made-by-agent', '--game', 'lantern');
    const id = 't3:lantern/art/token';
    const flags = ['--cards', '.', '--verdict', 'Use it', '--ticket', '1'];
    const promoted = await gm(['assets', 'promote', id, ...flags], { cwd, env });
    expect(promoted.err.join('\n')).toContain(`${id}  catalogue`);
    const handed = await run('sprite-forge', 'handoff', WALL, '--route', 'mock-broker');
    expect(handed.out.join('\n')).toContain(WALL);
  });
});

it('gm assets used-in scans an overlay game from a published worktree', async () => {
  const { root } = await fork();
  await gm(['assets', 'use', WALL, '--family', 'chunky-low-poly', '--pov', 'iso'], {
    cwd: root,
    env: { OGM_ASSETS_ROOT: preparedLibrary() },
  });
  await expect(usedInGames(root)).resolves.toMatchObject([{ dir: join(root, 'ogm') }]);
});

const JOB_ID = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';

async function startLedgers(place: string) {
  const game = await fork();
  mkdirSync(join(game.root, '.gm/context'), { recursive: true });
  writeFileSync(join(game.root, '.gm/context/ticket'), '71');
  /* A `gh` that finds no comments, so no test reads GitHub. */
  const bin = tempDir('overlay-gh-');
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { PATH: `${bin}:/usr/bin:/bin` };
  const run = (args: string[], from = place) => gm(args, { cwd: join(game.root, from), env });
  const read = (path: string) => readFileSync(join(game.ogm, path), 'utf8');
  const noRootLedger = () => {
    for (const path of ['design', 'game/design', 'docs']) expect(existsSync(join(game.root, path)), path).toBe(false);
  };
  return { ...game, env, run, read, noRootLedger };
}

describe.each(PLACES)('the ledgers of an overlay fork, from %s', { timeout: 60_000 }, (place) => {
  const ask = [
    'ask',
    '--topic',
    'Lives per run',
    '--question',
    'How many lives?',
    ...['--option', 'one=One', '--option', 'three=Three', '--recommend', 'one', '--reason', 'Short levels'],
  ];
  const request = (question: string) => [
    ...['command', 'request', '--job', JOB_ID, '--question', question, '--choice-kind', 'confirmation'],
    ...['--option', 'yes=Keep', '--option', 'no=Revise', '--preview', 'yes=look.png', '--preview', 'no=look.png'],
    ...['--recommend', 'yes'],
  ];

  it('gm ask writes the record every place reads', async () => {
    const { run, read, noRootLedger } = await startLedgers(place);
    expect((await run(ask)).err).toEqual([]);
    expect(read('design/decisions.json')).toContain('How many lives?');
    for (const from of PLACES) expect((await run(ask, from)).err.join('\n')).toContain('was already asked');
    noRootLedger();
  });

  it('gm decide and gm command request use the overlay ledgers', async () => {
    const { root, run, read, noRootLedger } = await startLedgers(place);
    writeFileSync(join(root, place, 'look.png'), await flat('#ff0000'));
    const decide = [
      ...['decide', '--job', JOB_ID, '--topic', 'Hero look', '--question', 'Keep this look?'],
      ...['--choice-kind', 'confirmation', '--option', 'yes=Keep', '--option', 'no=Revise'],
      ...['--preview', 'yes=look.png', '--preview', 'no=look.png', '--recommend', 'yes', '--reason', 'It matches'],
    ];
    expect((await run(decide)).err).toEqual([]);
    expect(read('design/decisions.json')).toContain('Keep this look?');
    expect((await run(decide)).err.join('\n')).toContain('was already asked');
    /* The app's answer to that Command is found through the same record. */
    const { command } = (JSON.parse(read('design/decisions.json')) as { decisions: { command: string }[] })
      .decisions[0]!;
    mkdirSync(join(root, '.gm/inbox/commands'), { recursive: true });
    writeFileSync(join(root, `.gm/inbox/commands/${command}.json`), '{"status":"answered","option_id":"yes"}');
    expect((await run(decide)).err.join('\n')).toContain('is already answered');
    expect((await run(request('Keep that hat?'))).err).toEqual([]);
    const reject = ['options', 'reject', '--words', 'kit', '--rule', 'kit only', '--scope', 'options'];
    await run([...reject, '--must', '{"packs":["kaykit"]}']);
    expect((await run(request('Keep that look?'))).err.join('\n')).toContain('missing-provenance');
    noRootLedger();
  });

  it('gm options reject writes the rules that options check, plan premises and gm qa read', async () => {
    const { root, run, read, noRootLedger } = await startLedgers(place);
    const reject = ['options', 'reject', '--words', 'kit only', '--rule', 'kit only', '--scope', 'look'];
    expect((await run([...reject, '--must', '{"packs":["kaykit"]}'])).err).toEqual([]);
    expect(read('design/feedback.json')).toContain('kit only');
    const options = ['options', 'check', '--option', 'a=Chunky', '--option', 'b=Flat'];
    for (const from of PLACES) {
      expect((await run(options, from)).err.join('\n')).toContain('missing-provenance a');
      const cwd = join(root, from);
      expect(ledgerRules({ cwd } as GmContext)).toEqual(['kit only']);
    }
    writeFileSync(join(root, 'tickets.json'), '[]');
    writeFileSync(join(root, 'decisions.json'), '[]');
    const from = (path: string) => relative(join(root, place), join(root, path));
    const sweep = await run([
      'plan',
      'premises',
      '--tickets',
      from('tickets.json'),
      '--decisions',
      from('decisions.json'),
    ]);
    expect(sweep.err).toEqual([]);
    noRootLedger();
  });
});

describe.each(PLACES)('the inventory and preferences of an overlay fork, from %s', { timeout: 60_000 }, (place) => {
  it('gm decisions check and raise use the overlay inventory and review folder', async () => {
    const { ogm, run, read } = await startLedgers(place);
    const inventory = [
      {
        id: 'd1',
        area: 'hero',
        question: 'Which hat?',
        why: 'Look',
        options: [
          { label: 'Red', media: 'chat:one' },
          { label: 'Blue', media: 'chat:two' },
        ],
        recommendation: 'Red: it reads',
        sources: ['brief'],
        status: 'open',
        answer: null,
        answered_at: null,
        ticket: null,
        kind: 'confirmation',
      },
    ];
    mkdirSync(join(ogm, 'docs'), { recursive: true });
    writeFileSync(join(ogm, 'docs/decisions.json'), JSON.stringify(inventory));
    await run(['decisions', 'render']);
    expect((await run(['decisions', 'check'])).out.join('\n')).toContain('decisions ok');
    writeFileSync(join(ogm, 'review/decisions.json'), '{"screens":{"pause":{"target":"review/target.png"}}}');
    expect((await run(['decisions', 'check'])).code).toBe(1);
    mkdirSync(join(ogm, 'design'), { recursive: true });
    writeFileSync(
      join(ogm, 'design/decisions.json'),
      JSON.stringify({
        schemaVersion: 1,
        decisions: [
          {
            command: 'cp_01JBX2R1A2B3C4D5E6F7G8H9JK',
            topic: 'hero choice',
            question: 'Which hat?',
            options: ['red', 'blue'],
            recommend: 'red',
            at: '2026-12-01T00:00:00Z',
          },
        ],
      }),
    );
    expect((await run(['decisions', 'raise', 'd1'])).out.join('\n')).toContain('already asked');
    expect(read('docs/decisions.json')).toContain('cp_01JBX2R1A2B3C4D5E6F7G8H9JK');
  });

  it('gm prefs check finds the overlay game and asks for its skill pack', async () => {
    const { run } = await startLedgers(place);
    expect((await run(['prefs', 'check'])).err.join('\n')).toContain('no installed gm-core skill');
  });
});

/**
 * `gameDir` is the folder a game owns: the fork root of an overlay, where its manifest, lock, review files and build are
 * not. A command that reads those wants `gameMetadataDir`. Say here why a file needs the owned folder instead.
 */
const OWNED_FOLDER: Record<string, string> = {
  'asset-scope.ts': 'resolves the overlay itself',
  'check-game-location.ts': 'resolves the overlay itself',
  'command-playables.ts': 'asks only whether gm runs inside a game',
  'commands/check/index.ts': 'the creative ticket gate, not checked on an overlay (#3111)',
  'commands/live-build/index.ts': 'the host serves the live build from the registered folder',
  'commands/look/check.ts': 'the boundary for stills: queued captures lie at the fork root',
  'commands/look/scope.ts': 'the boundary for stills: queued captures lie at the fork root',
  'commands/preview/index.ts': 'the registered folder names the game to publish',
  'commands/publish/index.ts': 'the registered folder; publish resolves the overlay from the commit',
  'commands/review/changed.ts': 'the registered folder names the game under review',
  'commands/review/post.ts': 'the registered folder names the game under review',
  'commands/trailer/index.ts': 'not checked on an overlay (#3111)',
  'decision-inventory.ts': 'resolves the overlay itself',
  'outbox.ts': 'defines it',
};

it('lists every file that asks for the owned folder instead of the overlay', () => {
  const src = fileURLToPath(new URL('../src', import.meta.url));
  const users = (readdirSync(src, { recursive: true }) as string[])
    .filter((file) => file.endsWith('.ts') && /\bgameDir\(/u.test(readFileSync(join(src, file), 'utf8')))
    .sort();
  expect(users).toEqual(Object.keys(OWNED_FOLDER).sort());
});
