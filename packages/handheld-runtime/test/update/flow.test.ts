import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env as testEnv } from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { packPak, unpackPak } from '../../../gm-cli/src/handheld/pack.js';
import { startFakeHandheldApi, type FakeApi, type Fault } from '../../../gm-verify/src/handheld/fake-api.js';
import type { UpdateState } from '../../js/player/update.js';

const exec = promisify(execFile);
const pkg = fileURLToPath(new URL('../..', import.meta.url));
const portable = fileURLToPath(new URL('../../../gm-cli/test/fixtures/handheld/bundle-mini/', import.meta.url));
const ogmrt = testEnv.OGM_FLOW_BINARY;
const curl = testEnv.OGM_FLOW_CURL;
const qemu = testEnv.OGM_FLOW_QEMU;
const docker = testEnv.OGM_FLOW_BUSYBOX;
const sysroot = testEnv.OGM_FLOW_SYSROOT;
const oldBuild = 'bld_00000000000000000000000001';
const newBuild = 'bld_00000000000000000000000002';
const claimToken = `ogp1.synthetic.${'A'.repeat(43)}`;
const gameId = 'g_00000000-0000-4000-8000-000000000001';

let scratch: string;
let runtime: string;
let updatePak: string;
let gamePak: string;
let gameArtifact: Awaited<ReturnType<typeof packPak>>;

async function makeRuntime(dir: string, version: string) {
  await Promise.all(['bin', 'js', 'etc', 'lib'].map((subdir) => mkdir(join(dir, subdir), { recursive: true })));
  const miyoo = join(pkg, 'pkg/miyoo');
  await Promise.all([
    cp(join(miyoo, 'run.sh'), join(dir, 'run.sh')),
    cp(join(miyoo, 'update.sh'), join(dir, 'update.sh')),
    cp(join(miyoo, 'cacert.pem'), join(dir, 'etc/cacert.pem')),
    cp(ogmrt!, join(dir, 'bin/ogmrt')),
    ...(curl ? [cp(curl, join(dir, 'bin/curl'))] : []),
    cp(join(scratch, 'player.js'), join(dir, 'js/player.js')),
    writeFile(join(dir, 'js/host.js'), 'void 0;\n'),
  ]);
  const manifest = [join(pkg, 'scripts/pack-runtime.mjs'), dir, version];
  if (version === '0.4.0') manifest.push(join(scratch, 'runtime.json'));
  await exec(process.execPath, manifest);
}

async function withCard(faults: Fault[], check: (card: string, api: FakeApi) => Promise<void>) {
  const card = await mkdtemp(join(scratch, 'card-'));
  const root = join(card, 'OGM');
  const api = await startFakeHandheldApi({
    library: {
      runtime: { path: updatePak, version: '0.4.0' },
      games: [
        {
          path: gamePak,
          gameId,
          slug: 'dot-chase',
          title: 'Dot Chase',
          buildId: newBuild,
          kind: 'ogm',
        },
      ],
    },
    claimTokens: [claimToken],
    faults,
  });
  try {
    const installed = join(root, 'games/dot-chase', oldBuild);
    await mkdir(join(card, 'App/OGM'), { recursive: true });
    await mkdir(installed, { recursive: true });
    await mkdir(join(card, 'sysroot/sys/class/net/wlan0'), { recursive: true });
    await mkdir(join(root, 'runtime'), { recursive: true });
    await unpackPak(gamePak, installed);
    await writeFile(
      join(installed, 'game.json'),
      JSON.stringify({
        v: 1,
        gameId,
        slug: 'dot-chase',
        title: 'Dot Chase',
        kind: 'ogm',
        buildId: oldBuild,
        pakSha256: gameArtifact.pakSha256,
        pakSizeBytes: gameArtifact.pakBytes,
        installedAt: '2026-12-12T00:00:00Z',
      }),
    );
    await Promise.all([
      cp(runtime, join(root, 'runtime/0.3.0'), { recursive: true }),
      cp(join(pkg, 'pkg/miyoo/launch.sh'), join(card, 'App/OGM/launch.sh')),
      writeFile(join(root, 'runtime/current'), '0.3.0\n'),
      writeFile(join(root, 'games/dot-chase/current'), oldBuild + '\n'),
      writeFile(join(card, 'sysroot/sys/class/net/wlan0/operstate'), 'up\n'),
      writeFile(
        join(root, 'pair.json'),
        JSON.stringify({ v: 1, claimToken, apiBase: api.apiBase, expiresAt: '2030-01-01T00:00:00Z', account: 'Kevin' }),
      ),
    ]);
    await check(card, api);
  } finally {
    await api.close();
  }
}

async function launch(card: string, mode: 'check' | 'press' | 'launch', online = true): Promise<UpdateState> {
  const base = docker ? '/mnt/SDCARD' : card;
  const env = {
    ...testEnv,
    OGM_ROOT: join(base, 'OGM'),
    OGM_RUN: join(base, 'run'),
    OGM_SYSROOT: join(base, online ? 'sysroot' : 'offline'),
    OGM_PRESENTER: 'none',
    OGM_AUDIO: 'null',
    OGM_EXEC_WRAPPER: docker ? '/ogm-qemu' : qemu ? `${qemu} -L ${sysroot}` : 'env',
    OGM_CURL: curl ? '' : 'curl',
    OGM_CURL_WRAPPER: docker ? '/ogm-qemu' : curl && qemu ? `${qemu} -L ${sysroot}` : '',
    OGM_ALLOW_HTTP: '1',
    OGM_FLOW_MODE: mode,
  };
  const args = [join(base, 'App/OGM/launch.sh'), '--test-api', '--logical', '2x2'];
  if (docker) {
    const keys = Object.keys(env).filter((key) => key.startsWith('OGM_') && !key.startsWith('OGM_FLOW_'));
    await exec(
      'docker',
      [
        'run',
        '--rm',
        '--platform',
        'linux/arm/v7',
        '--cpus',
        '2',
        '--memory',
        '128m',
        '--network',
        'host',
        '--user',
        `${process.getuid!()}:${process.getgid!()}`,
        '-v',
        `${card}:${base}`,
        '-v',
        `${qemu}:/ogm-qemu:ro`,
        '-v',
        `${docker}:/busybox:ro`,
        ...[...keys, 'OGM_FLOW_MODE'].flatMap((key) => ['-e', key]),
        '--entrypoint',
        '/busybox',
        'debian:bookworm',
        'sh',
        '-ec',
        'PATH="/tmp/ogm-bin:$PATH"; export PATH; /busybox mkdir /tmp/ogm-bin; /busybox --install -s /tmp/ogm-bin; exec sh "$@"',
        'ogm-smoke',
        ...args,
      ],
      { env, timeout: 60_000 },
    );
  } else {
    await exec('sh', args, { env, timeout: 60_000 });
  }
  return JSON.parse(await readFile(join(card, 'run/flow-state.json'), 'utf8')) as UpdateState;
}

const pointer = async (card: string, path: string) => (await readFile(join(card, 'OGM', path), 'utf8')).trim();

describe.skipIf(!ogmrt)('Player update through launch.sh and ogmrt', () => {
  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'ogm-hx25-flow-'));
    await build({
      entryPoints: [join(pkg, 'test/fixtures/update-player.ts')],
      outfile: join(scratch, 'player.js'),
      bundle: true,
      format: 'iife',
    });
    runtime = join(scratch, 'old');
    await makeRuntime(runtime, '0.3.0');
    const packRoot = join(scratch, 'pack');
    const versionDir = 'OGM/runtime/0.4.0';
    await makeRuntime(join(packRoot, versionDir), '0.4.0');
    const files = (await readdir(join(packRoot, versionDir), { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(packRoot.length + 1))
      .sort();
    updatePak = join(scratch, 'runtime.ogmpak');
    await exec('tar', [
      '--format=ustar',
      '--blocking-factor=1',
      '-cf',
      updatePak,
      '-C',
      scratch,
      'runtime.json',
      '-C',
      packRoot,
      ...files,
    ]);
    gamePak = join(scratch, 'dot-chase.ogmpak');
    const bundle = join(scratch, 'bundle');
    await cp(portable, bundle, { recursive: true });
    const metadata = join(bundle, 'portable.json');
    const input = JSON.parse(await readFile(metadata, 'utf8')) as Record<string, unknown>;
    await writeFile(metadata, JSON.stringify({ ...input, slug: 'dot-chase', title: 'Dot Chase' }));
    gameArtifact = await packPak(bundle, gamePak);
  }, 25_000);

  afterAll(async () => {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  });

  it('shows the installed build offline without touching the API', async () => {
    await withCard([], async (card, api) => {
      expect((await launch(card, 'check', false)).phase).toBe('offline');
      const frame = JSON.parse(await readFile(join(card, 'run/first-frame'), 'utf8')) as { ticks: number };
      expect(frame).toMatchObject({ version: '0.3.0', build: oldBuild });
      expect(frame.ticks).toBeLessThan(15);
      expect(api.log()).toEqual([]);
    });
  }, 65_000);

  it('pairs, retries library errors, resumes a truncated pak and installs on the next launch', async () => {
    await withCard(
      [
        { route: 'library', kind: '500', times: 2 },
        { route: 'download', kind: 'truncate', times: 1, afterBytes: 1024 },
      ],
      async (card, api) => {
        expect((await launch(card, 'check')).phase).toBe('ready');
        expect(
          api
            .log()
            .filter((entry) => entry.path.endsWith('/library'))
            .map((entry) => entry.status),
        ).toEqual([500, 500, 200]);
        const resumed = api.log().find((entry) => entry.range === 'bytes=1024-');
        expect(resumed).toMatchObject({ status: 206, auth: true });
        console.info('PASS resume Range:', resumed?.range);
        await expect(pointer(card, 'data/credential.json')).resolves.toContain('"displayName":"Kevin"');
        await expect(pointer(card, 'pair.json')).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await pointer(card, 'games/dot-chase/current')).toBe(oldBuild);
        expect(await pointer(card, 'runtime/current')).toBe('0.3.0');
        await launch(card, 'launch', false);
        expect(await pointer(card, 'games/dot-chase/current')).toBe(newBuild);
        expect(await pointer(card, 'games/dot-chase/previous')).toBe(oldBuild);
        expect(await pointer(card, 'runtime/current')).toBe('0.4.0');
        expect(await pointer(card, 'runtime/previous')).toBe('0.3.0');
        await expect(pointer(card, 'runtime/pending')).rejects.toMatchObject({ code: 'ENOENT' });
        console.info(`update-smoke: ok runtime=0.4.0 dot-chase=${newBuild}`);
      },
    );
  }, 65_000);

  it.each([
    { kind: '404', times: 1, code: 'notfound' },
    { kind: 'badsha', times: 2, code: 'checksum' },
  ] as const)(
    'keeps the installed game when its download returns $kind',
    async ({ kind, times, code }) => {
      await withCard([{ route: 'download', kind, times }], async (card) => {
        const state = await launch(card, 'check');
        expect(state.items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ kind: 'game', status: 'failed', error: code }),
            expect.objectContaining({ kind: 'runtime', status: 'staged' }),
          ]),
        );
        await expect(pointer(card, `cache/staged/dot-chase/${newBuild}/.ok`)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await pointer(card, 'games/dot-chase/current')).toBe(oldBuild);
      });
    },
    65_000,
  );

  it('applies updates with one call to updateAll', async () => {
    await withCard([], async (card) => {
      await launch(card, 'press');
      expect(await pointer(card, 'games/dot-chase/current')).toBe(newBuild);
      expect(await pointer(card, 'runtime/current')).toBe('0.4.0');
    });
  }, 65_000);
});
