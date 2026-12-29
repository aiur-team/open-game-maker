import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

import { buildSlowPhoneReport, type HoldResult, type SlowPhoneFile } from '../src/qa/slow-phone.js';

const exec = promisify(execFile);
const fixture = fileURLToPath(new URL('../../../apps/web/e2e/fixtures/bridge-game/', import.meta.url));
const runner = fileURLToPath(new URL('../dist/app-capture/slow-phone.js', import.meta.url));

type RunnerOutput = {
  candidate: { files: SlowPhoneFile[]; errors: string[]; holds: HoldResult[] };
  good?: { files: SlowPhoneFile[]; errors: string[] };
};

function makeBuild(dir: string, preloadPaths: string[], latePath?: string): void {
  cpSync(fixture, dir, { recursive: true });
  const htmlPath = join(dir, 'index.html');
  const source = readFileSync(htmlPath, 'utf8');
  const script = source.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  if (!script) throw new Error('bridge fixture script missing');
  const preload = preloadPaths.map((p) => `await (await fetch(${JSON.stringify(p)})).arrayBuffer();`).join('\n');
  const late = latePath ? `setTimeout(() => { void fetch(${JSON.stringify(latePath)}); }, 300);` : '';
  const code = script
    .replace(
      "const manifest = await (await fetch('./manifest.json')).json();",
      `const manifest = await (await fetch('./manifest.json')).json();\n${preload}`,
    )
    .replace(
      "send('load.frame', {});",
      `send('load.frame', {}); send('load.done', { ms: 0, fetchedBytes: 0, cachedBytes: 0, fetchedFiles: 0, cachedFiles: 0, persisted: null }); ${late}`,
    );
  writeFileSync(join(dir, 'game.js'), code);
  writeFileSync(
    htmlPath,
    source.replace(/<script type="module">[\s\S]*?<\/script>/, '<script type="module" src="./game.js"></script>'),
  );
}

async function runSlowPhone(dist: string, good?: string): Promise<RunnerOutput> {
  expect(existsSync(runner)).toBe(true);
  const outRoot = mkdtempSync(join(tmpdir(), 'gm-slow-phone-out-'));
  const outFile = join(outRoot, 'result.json');
  try {
    const plan = {
      dist,
      ...(good ? { good } : {}),
      software: true,
    };
    await exec(process.execPath, [runner, outFile, JSON.stringify(plan)], { timeout: 120_000 });
    return JSON.parse(readFileSync(outFile, 'utf8')) as RunnerOutput;
  } finally {
    rmSync(outRoot, { recursive: true, force: true });
  }
}

describe('slow-phone app-capture runner', () => {
  it('measures cold phone loads before loading closes, prefers .br, flags uncompressed and wide files, and catches regressions against --good', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gm-slow-phone-builds-'));
    try {
      const good = join(root, 'good');
      const candidate = join(root, 'candidate');

      makeBuild(
        good,
        ['./assets/startup.json', './assets/sounds/hit.wav', './assets/art/bg-2048w.webp'],
        './assets/sounds/late.ogg',
      );
      mkdirSync(join(good, 'assets/sounds'), { recursive: true });
      mkdirSync(join(good, 'assets/art'), { recursive: true });
      writeFileSync(join(good, 'assets/startup.json'), JSON.stringify({ data: 'x'.repeat(8_000) }));
      writeFileSync(join(good, 'assets/startup.json.br'), Buffer.alloc(120, 1));
      writeFileSync(join(good, 'assets/sounds/hit.wav'), Buffer.alloc(4_000, 2));
      writeFileSync(join(good, 'assets/art/bg-2048w.webp'), Buffer.alloc(3_000, 3));
      writeFileSync(join(good, 'assets/sounds/late.ogg'), Buffer.alloc(50_000, 4));

      makeBuild(
        candidate,
        [
          './assets/startup.json',
          './assets/sounds/hit.wav',
          './assets/art/bg-2048w.webp',
          './assets/sounds/menu-music.ogg',
        ],
        './assets/sounds/late.ogg',
      );
      mkdirSync(join(candidate, 'assets/sounds'), { recursive: true });
      mkdirSync(join(candidate, 'assets/art'), { recursive: true });
      writeFileSync(join(candidate, 'assets/startup.json'), JSON.stringify({ data: 'x'.repeat(8_000) }));
      writeFileSync(join(candidate, 'assets/startup.json.br'), Buffer.alloc(120, 1));
      writeFileSync(join(candidate, 'assets/sounds/hit.wav'), Buffer.alloc(4_000, 2));
      writeFileSync(join(candidate, 'assets/art/bg-2048w.webp'), Buffer.alloc(3_000, 3));
      writeFileSync(join(candidate, 'assets/sounds/menu-music.ogg'), Buffer.alloc(25_000, 5));
      writeFileSync(join(candidate, 'assets/sounds/late.ogg'), Buffer.alloc(50_000, 4));

      const raw = await runSlowPhone(candidate, good);
      const goodReport = buildSlowPhoneReport('good', raw.good!.files);
      const candidateReport = buildSlowPhoneReport('candidate', raw.candidate.files, { good: goodReport });

      const startup = goodReport.files.find((f) => f.path === 'assets/startup.json');
      expect(startup).toMatchObject({ bytes: 120, compressed: true });
      expect(startup!.rawBytes).toBeGreaterThan(8_000);
      expect(goodReport.files.some((f) => f.path === 'assets/sounds/late.ogg')).toBe(false);
      expect(goodReport.uncompressed.map((f) => f.path)).toContain('assets/sounds/hit.wav');
      expect(goodReport.otherScreenSize.map((f) => f.path)).toContain('assets/art/bg-2048w.webp');

      expect(candidateReport.verdict).toBe('fail');
      expect(candidateReport.comparison?.exceeded).toBe(true);
      expect(candidateReport.comparison?.addedOrGrown[0]).toMatchObject({
        path: 'assets/sounds/menu-music.ogg',
        deltaBytes: 25_000,
      });

      const repeat = await runSlowPhone(good);
      const repeatReport = buildSlowPhoneReport('good', repeat.candidate.files);
      expect(repeatReport.totalBytes).toBe(goodReport.totalBytes);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 180_000);
});

/** A build whose loading layer closes at once, and whose title button `Play` comes when `title` calls `play()`. */
function makeTitle(dir: string, title: string): void {
  cpSync(fixture, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  const modes = [{ id: 'play', label: 'Play', tap: 'Play>Start' }];
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, modes }));
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  const done =
    "send('load.done', { ms: 0, fetchedBytes: 0, cachedBytes: 0, fetchedFiles: 0, cachedFiles: 0, persisted: null });";
  const play =
    "const play = () => { document.getElementById('canvas').innerHTML = '<button style=\"padding:20px\">Play</button>'; };";
  const frame = "send('load.frame', {});";
  if (!html.includes(frame)) throw new Error('bridge fixture changed');
  writeFileSync(join(dir, 'index.html'), html.replace(frame, `${frame} ${done} ${play} ${title}`));
  mkdirSync(join(dir, 'sounds'));
  writeFileSync(join(dir, 'sounds/hit.mp3'), Buffer.alloc(2_000, 1));
}

describe('slow-phone hold', () => {
  it.each([
    ['background', 'does not wait for a sound it fetches early', "void fetch('./sounds/hit.mp3'); play();"],
    ['waits', 'waits for the sound after the loading layer is gone', "void fetch('./sounds/hit.mp3').then(play);"],
    [
      'waits',
      'gives up on the sound after seven seconds',
      "void Promise.race([fetch('./sounds/hit.mp3'), new Promise((done) => setTimeout(done, 7000))]).then(play);",
    ],
  ])(
    'says %s when the title %s',
    async (result, _name, title) => {
      const root = mkdtempSync(join(tmpdir(), 'gm-slow-phone-hold-'));
      try {
        const dist = join(root, 'dist');
        makeTitle(dist, title);
        const [sounds, music, video] = (await runSlowPhone(dist)).candidate.holds;
        expect(sounds).toMatchObject({ kind: 'sounds', result, files: [{ path: 'sounds/hit.mp3' }] });
        expect(music).toMatchObject({ kind: 'music', result: 'not requested' });
        expect(video).toMatchObject({ kind: 'video', result: 'not requested' });
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
