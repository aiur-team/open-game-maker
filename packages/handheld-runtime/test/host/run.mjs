import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chainHash, verifyRecord, b64uDecode } from '@gm/device-sync/device';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const native = process.env.OGM_RUNTIME_TEST_BINARY ?? at('../../build/x86/ogmrt');
const hostBundle = at('../../dist/host.js');
const evidence = process.env.OGM_PLAYER_EVIDENCE ? resolve(process.env.OGM_PLAYER_EVIDENCE) : undefined;
const root = await mkdtemp(join(tmpdir(), 'ogm-player-host-'));
const capabilities = ['host.pause', 'host.menuResume', 'host.back', 'host.scores', 'lifecycle.suspend', 'events'];
const gameId = 'g-mini-host-fixture';
const settings = { mute: false, volume: 0.37, textScale: 1, reduceMotion: false };

function command(file, args, env = process.env) {
  const result = spawnSync(file, args, { encoding: 'utf8', env, timeout: 25_000 });
  assert.equal(result.status, 0, result.error?.message ?? `${result.stdout}\n${result.stderr}`);
  return result;
}

async function fixture(name, source) {
  const directory = join(root, name);
  const card = join(directory, 'card');
  const run = join(directory, 'run');
  const game = join(directory, 'game');
  await Promise.all([
    mkdir(join(card, 'data'), { recursive: true }),
    mkdir(run, { recursive: true }),
    mkdir(game, { recursive: true }),
  ]);
  await Promise.all([
    writeFile(join(game, 'game.js'), source),
    writeFile(join(game, 'fixture-worker.mjs'), await readFile(at('./fixture-worker.mjs'), 'utf8')),
    writeFile(join(game, 'game.json'), JSON.stringify({ v: 1, gameId, buildId: 'build-mini-fixture' })),
    writeFile(
      join(game, 'portable.json'),
      JSON.stringify({
        entry: 'game.js',
        logical: { w: 320, h: 240 },
        scoreboards: [{ key: 'high', title: 'High score', order: 'desc', unit: 'points' }],
      }),
    ),
    writeFile(join(card, 'data', 'player-settings.json'), JSON.stringify(settings)),
  ]);
  return { directory, card, run, game };
}

async function nativeRun(tree, input, extra = []) {
  const args = [...extra];
  if (input) {
    const inputPath = join(tree.directory, 'input.txt');
    await writeFile(inputPath, input);
    args.push('--input-replay', inputPath);
  }
  const result = command(
    native,
    [...args, '--host', hostBundle, '--game', tree.game, '--worker-sync', '--ticks', '100', '--state-json', '--quiet'],
    {
      ...process.env,
      OGM_ROOT: tree.card,
      OGM_RUN: tree.run,
      OGM_AUDIO: 'null',
      OGM_PRESENTER: 'none',
    },
  );
  const stateLine = result.stdout.split('\n').find((line) => line.startsWith('state '));
  assert.ok(stateLine, result.stdout);
  return { ...JSON.parse(stateLine.slice(6)), stderr: result.stderr };
}

async function chromiumRun(source) {
  const bundleShim = (filename, globalName) =>
    build({
      entryPoints: [at(filename)],
      bundle: true,
      format: 'iife',
      globalName,
      write: false,
    });
  const [bundle, worker, replay, workerFixture] = await Promise.all([
    bundleShim('../../../sdk/src/mini/shim.ts', 'MiniShim'),
    bundleShim('../../js/host/worker.ts', 'MiniWorker'),
    bundleShim('../../../host/src/replay.ts', 'HostReplay'),
    readFile(at('./fixture-worker.mjs'), 'utf8'),
  ]);
  const angle = process.env.GM_VERIFY_SOFTWARE_GL === '1' ? 'swiftshader' : 'gl-egl';
  const browser = await chromium.launch({
    executablePath: process.env.OGM_PLAYER_CHROMIUM,
    args: [`--use-angle=${angle}`, '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error));
    const player = 'https://player.ogm.invalid';
    const game = 'https://game.ogm.invalid';
    await page.route(`${player}/**`, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><script>
      let port, sequence = 0;
      const send = (t, payload) => port.postMessage(JSON.stringify({ v: 1, id: 'h-' + ++sequence, t, payload }));
      addEventListener('message', ({data,origin,source}) => {
        if (port || origin !== ${JSON.stringify(game)} || source !== document.querySelector('iframe').contentWindow ||
            typeof data !== 'string' || JSON.parse(data).t !== 'hello') return;
        const channel = new MessageChannel();
        port = channel.port1;
        port.onmessage = ({data}) => {
          if (JSON.parse(data).t !== 'ready') return;
          const insets = {top:0,right:0,bottom:0,left:0};
          send('viewport', {w:320,h:240,dpr:1,orientation:'landscape',safe:insets,controlsInset:insets});
          send('settings', ${JSON.stringify(settings)});
          send('lifecycle.resume', {});
          globalThis.sendFixtureInput = () => {
            send('input.frame', {playerIndex:0,tick:500,source:'gamepad',actions:{go:true}});
            setTimeout(() => send('input.frame', {playerIndex:0,tick:566,source:'gamepad',actions:{go:false}}), 33);
          };
        };
        source.postMessage(JSON.stringify({v:1,id:'hello',t:'hello',payload:{
          protocol:1, capabilities:${JSON.stringify(capabilities)}, mode:'play', build:'published',
          startupHold:true, playerIndex:0, tier:'mini',
        }}), origin, [channel.port2]);
      });
    </script><iframe src="${game}/" width="320" height="240"></iframe>`,
      }),
    );
    await page.route(`${game}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/shim.js')
        return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
      if (path === '/worker-shim.js')
        return route.fulfill({ contentType: 'text/javascript', body: worker.outputFiles[0].text });
      if (path === '/replay-shim.js')
        return route.fulfill({ contentType: 'text/javascript', body: replay.outputFiles[0].text });
      if (path === '/fixture-worker.mjs') return route.fulfill({ contentType: 'text/javascript', body: workerFixture });
      if (path === '/game.js') return route.fulfill({ contentType: 'text/javascript', body: source });
      if (path !== '/') return route.fulfill({ status: 404 });
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><canvas width="320" height="240"></canvas>
        <script src="/shim.js"></script><script src="/worker-shim.js"></script><script src="/replay-shim.js"></script><script>
          Object.defineProperty(globalThis, '__ogmMiniWorker', { value: MiniWorker.createBrowserWorker(location.origin + '/') });
          const mini = MiniShim.installMiniRealm(document.querySelector('canvas'));
          Object.assign(globalThis, { canvas: mini.canvas, loadImage: mini.loadImage, registerBitmapFont: mini.registerBitmapFont });
        </script><script src="/game.js"></script>`,
      });
    });
    await page.goto(player);
    await page.waitForFunction(() => typeof globalThis.sendFixtureInput === 'function');
    await page.evaluate(() => globalThis.sendFixtureInput());
    const frame = page.frames().find((candidate) => candidate.url().startsWith(game));
    assert.ok(frame);
    await frame.waitForFunction(() => {
      const state = JSON.parse(globalThis.render_game_to_text()).state;
      return state.counter === 1 && state.workerAnswer === 42;
    });
    assert.deepEqual(errors, []);
    const serialized = await frame.evaluate(() => {
      const { state } = JSON.parse(globalThis.render_game_to_text());
      return JSON.stringify({ state, fingerprint: globalThis.HostReplay.replayFingerprint(state) });
    });
    return JSON.parse(serialized);
  } finally {
    await browser.close();
  }
}

async function compileFixture(name) {
  const compiled = await build({
    entryPoints: [at(name)],
    bundle: true,
    format: 'iife',
    target: 'es2020',
    platform: 'browser',
    minify: true,
    write: false,
  });
  return compiled.outputFiles[0].text;
}

try {
  command(process.execPath, [at('../../js/build.mjs')]);
  const compiled = await compileFixture('./sdk-fixture.ts');
  const sdk = await fixture('sdk', compiled);
  const saved = await nativeRun(sdk, '30 29 1\n34 29 0\n60 116 1\n61 116 0\n');
  const expected = {
    counter: 1,
    settings: 0.37,
    viewport: 320,
    restored: 0,
    capabilities,
    nativeHidden: true,
    workerAnswer: 42,
  };
  assert.deepEqual(saved.state, expected, saved.stderr);
  const elapsed = Number(saved.stderr.match(/suspend: flushed in (\d+) ms/)?.[1]);
  assert.ok(elapsed < 250, saved.stderr);
  const restored = await nativeRun(sdk);
  assert.deepEqual(restored.state, { ...expected, restored: 1 }, restored.stderr);
  const poweredDuringBoot = await nativeRun(
    sdk,
    '0 116 1\n1 116 0\n35 116 1\n36 116 0\n45 57 1\n46 57 0\n55 29 1\n59 29 0\n',
  );
  assert.deepEqual(poweredDuringBoot.state, { ...expected, counter: 2, restored: 1 }, poweredDuringBoot.stderr);
  const stats = JSON.parse(await readFile(join(sdk.card, 'data', 'last-session.json'), 'utf8'));
  assert.ok(stats.fpsAvg > 0 && stats.fpsMin1s > 0 && stats.peakHeapBytes > 0);
  if (!process.argv.includes('--native-only')) {
    assert.deepEqual(await chromiumRun(compiled), { state: saved.state, fingerprint: saved.fingerprint });
  }

  const updated = await nativeRun(sdk, '30 29 1\n34 29 0\n60 116 1\n61 116 0\n');
  assert.deepEqual(updated.state, { ...expected, counter: 2, restored: 1 }, updated.stderr);
  const saves = join(sdk.card, 'data', gameId, 'saves');
  const [profile] = await readdir(saves);
  const slot = join(saves, profile, 'auto.json');
  await writeFile(slot, '{"damaged":true}');
  const recovered = await nativeRun(sdk);
  assert.deepEqual(recovered.state, { ...expected, restored: 1 }, recovered.stderr);

  const replay = await fixture('replay', compiled);
  const recordPath = join(replay.directory, 'input.json');
  const snapshot = { counter: 8, entities: {}, players: [] };
  await writeFile(
    recordPath,
    JSON.stringify({
      version: 1,
      meta: {
        game: 'counter',
        buildId: 'build-mini-fixture',
        seed: 8,
        mode: 'solo',
        device: { w: 320, h: 240, dpr: 1 },
        replayable: true,
      },
      keyframes: [{ tick: 0, state: snapshot, fingerprint: '0'.repeat(64) }],
      inputs: [true, false].map((go, index) => ({
        tick: index + 1,
        frame: { playerIndex: 0, tick: index + 1, source: 'gamepad', actions: { go } },
      })),
      events: [],
    }),
  );
  const trace = join(replay.directory, 'trace.jsonl');
  const firstReplay = await nativeRun(replay, null, ['--replay', recordPath, '--trace', trace]);
  assert.deepEqual(firstReplay.state, { ...snapshot, counter: 9 }, firstReplay.stderr);
  const firstTrace = await readFile(trace, 'utf8');
  const secondReplay = await nativeRun(replay, null, ['--replay', recordPath, '--trace', trace]);
  assert.deepEqual(secondReplay.state, firstReplay.state);
  assert.equal(await readFile(trace, 'utf8'), firstTrace);
  assert.equal(firstTrace.trim().split('\n').length, 100);

  const scored = await fixture('sdk-scores', await compileFixture('./sdk-scores-fixture.ts'));
  const sdkScores = await nativeRun(scored);
  const { first, second, best, top } = sdkScores.state;
  assert.equal(first?.status, 'accepted', JSON.stringify(sdkScores));
  assert.equal(second?.status, 'accepted', JSON.stringify(sdkScores));
  assert.equal(first.personalBest, true);
  assert.equal(second.personalBest, true);
  assert.deepEqual([best.value, best.mine, best.source], [31, true, 'device']);
  assert.deepEqual(
    top.map(({ value }) => value),
    [31],
  );
  const signedScores = (await readFile(join(scored.card, 'data', gameId, 'scores.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    signedScores.map(({ id }) => id),
    [first.id, second.id],
  );

  const wire = await fixture('wire', await readFile(at('./wire-fixture.js'), 'utf8'));
  const input = '22 1 1\n23 1 0\n75 57 1\n76 57 0\n';
  if (evidence) await mkdir(evidence, { recursive: true });
  const dump = evidence ? ['--dump-screen', `40:${join(evidence, 'pause-640.png')}`] : [];
  const observed = await nativeRun(wire, input, dump);
  assert.equal(observed.state.menu, 1);
  assert.equal(observed.state.nativeHidden, true);
  assert.deepEqual(observed.state.offline, { requestId: 'offline-check', ok: false, error: 'offline' });
  assert.deepEqual(
    observed.state.scores.map(({ ok }) => ok),
    [true, true, false],
  );
  assert.equal(observed.state.scores[2].error, 'unknown_board');
  if (evidence)
    await nativeRun(wire, input, ['--screen', '752x560', '--dump-screen', `40:${join(evidence, 'pause-752.png')}`]);
  const data = join(wire.card, 'data');
  const identity = JSON.parse(await readFile(join(data, 'device.json'), 'utf8'));
  const records = (await readFile(join(data, gameId, 'scores.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(records.length, evidence ? 4 : 2);
  assert.deepEqual(
    records.slice(0, 2).map(({ seq, value }) => [seq, value]),
    [
      [1, 27],
      [2, 31],
    ],
  );
  assert.equal(records[1].prev, chainHash(records[0]));
  for (const record of records) assert.ok(verifyRecord(record, b64uDecode(identity.publicKey)));
  console.log(
    JSON.stringify({
      counter: saved.state.counter,
      fingerprint: saved.fingerprint,
      suspendMs: elapsed,
      scores: records.length,
    }),
  );
} finally {
  await rm(root, { force: true, recursive: true });
}
