import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { profileManifest } from '../../gm-verify/test/profile-fixture.js';
import { blobId } from '../src/commands/look/check.js';
import { captureMetadataPath } from '../src/look/run-provenance.js';
import { sha256 } from '../src/look/scope.js';
import { gm, tempDir } from './helpers.js';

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
  launchChromium: async () => ({ close: async () => {} }),
  driveJourney: async (_browser: unknown, _url: string, _journey: unknown, options: { outDir: string }) => {
    seen.outDirs.push(options.outDir);
    return { verdict: 'pass', steps: [], console: [], skipped: 0, unchecked: [] };
  },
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

const MANIFEST = {
  ...profileManifest('webgl2'),
  id: 'lantern',
  images: { logo: { mode: 'layered', plate: 'media/plate.png', layers: [] } },
};

type Fork = { root: string; ogm: string };

/** An upstream project at the root, with its own package, and one built game in `ogm/`. */
async function fork(): Promise<Fork> {
  const root = tempDir('overlay-commands-');
  const ogm = join(root, 'ogm');
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  put('package.json', '{"name":"upstream","scripts":{"build":"exit 9"}}');
  put('game/main.txt', 'upstream');
  put('ogm/package.json', '{"name":"lantern","scripts":{"build":"node build.cjs"}}');
  put('ogm/gm.manifest.json', JSON.stringify(MANIFEST));
  put('ogm/dist/index.html', '<!doctype html>');
  put('ogm/dist/design/design.json', '{}');
  put('ogm/review/decisions.json', '{"screens":{"play":{"target":"review/target.png"}}}');
  put('ogm/review/target.png', 'target');
  put('ogm/review/still.png', 'still');
  put('ogm/qa/starts.json', '{"duel":{"mode":"host"}}');
  put('body.md', 'Sheet: `review/still.png`\n');
  mkdirSync(join(ogm, 'public/media'), { recursive: true });
  await sharp({ create: { width: 40, height: 20, channels: 4, background: '#0000ff' } })
    .png()
    .toFile(join(ogm, 'public/media/plate.png'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd: root });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'game');
  return { root, ogm };
}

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

  it('gm qa drive serves the overlay build and keeps its default output in the overlay', async () => {
    const { root, ogm, cwd } = await start();
    const [state, journey] = [join(root, 'state.json'), join(root, 'solo.json')];
    writeFileSync(state, '{"cookies":[],"origins":[]}');
    writeFileSync(journey, '{"name":"solo","steps":[{"do":"click","text":"Play"}]}');
    const result = await gm(
      ['qa', 'drive', '--app', 'https://app.example/play/game', '--storage', state, '--journey', journey],
      { cwd },
    );
    expect(result.err).toEqual([]);
    expect(seen.served).toEqual([join(ogm, 'dist')]);
    expect(seen.outDirs).toEqual([join(ogm, 'shots/qa')]);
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

/**
 * `gameDir` is the folder a game owns: the fork root of an overlay, where its manifest, lock, review files and build are
 * not. A command that reads those wants `gameMetadataDir`. Say here why a file needs the owned folder instead.
 */
const OWNED_FOLDER: Record<string, string> = {
  'asset-scope.ts': 'not checked on an overlay (#3111)',
  'assets-allowlist.ts': 'not checked on an overlay (#3111)',
  'check-game-location.ts': 'resolves the overlay itself',
  'commands/ask/index.ts': 'decision ledger, not checked on an overlay (#3111)',
  'commands/check/index.ts': 'the creative ticket gate, not checked on an overlay (#3111)',
  'commands/command/request.ts': 'not checked on an overlay (#3111)',
  'commands/decide/index.ts': 'decision ledger, not checked on an overlay (#3111)',
  'commands/decisions/check.ts': 'decision ledger, not checked on an overlay (#3111)',
  'commands/decisions/raise.ts': 'decision ledger, not checked on an overlay (#3111)',
  'commands/live-build/index.ts': 'the host serves the live build from the registered folder',
  'commands/look/check.ts': 'the boundary for stills: queued captures lie at the fork root',
  'commands/look/scope.ts': 'the boundary for stills: queued captures lie at the fork root',
  'commands/options/check.ts': 'feedback ledger, not checked on an overlay (#3111)',
  'commands/options/reject.ts': 'feedback ledger, not checked on an overlay (#3111)',
  'commands/plan/premises.ts': 'feedback ledger, not checked on an overlay (#3111)',
  'commands/prefs/check.ts': 'not checked on an overlay (#3111)',
  'commands/preview/index.ts': 'the registered folder names the game to publish',
  'commands/publish/index.ts': 'the registered folder; publish resolves the overlay from the commit',
  'commands/review/changed.ts': 'the registered folder names the game under review',
  'commands/review/post.ts': 'the registered folder names the game under review',
  'commands/trailer/index.ts': 'not checked on an overlay (#3111)',
  'decision-inventory.ts': 'resolves the overlay itself',
  'outbox.ts': 'defines it',
  'qa.ts': 'feedback ledger, written to the same folder by gm options reject',
  'settled-answers.ts': 'decision ledger, not checked on an overlay (#3111)',
};

it('lists every file that asks for the owned folder instead of the overlay', () => {
  const src = fileURLToPath(new URL('../src', import.meta.url));
  const users = (readdirSync(src, { recursive: true }) as string[])
    .filter((file) => file.endsWith('.ts') && /\bgameDir\(/u.test(readFileSync(join(src, file), 'utf8')))
    .sort();
  expect(users).toEqual(Object.keys(OWNED_FOLDER).sort());
});
