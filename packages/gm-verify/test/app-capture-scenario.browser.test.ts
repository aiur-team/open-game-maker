import { execFile, execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { chromium } from 'playwright';
import { hasFfmpeg } from '../src/capture.js';

const exec = promisify(execFile);
const fixture = fileURLToPath(new URL('../../../apps/web/e2e/fixtures/bridge-game/', import.meta.url));
const runner = fileURLToPath(new URL('../dist/app-capture/runner.js', import.meta.url));

/* Capture `scenario` from a copy of the bridge fixture whose build declares `declared`; the runner's exit and stderr. */
async function capture(scenario: string, declared: string[], input = '', video = false, windowKeys = false) {
  const root = mkdtempSync(join(tmpdir(), 'gm-app-capture-scenario-'));
  const game = join(root, 'game');
  try {
    cpSync(fixture, game, { recursive: true });
    /* The capture page's policy allows the game's own script files only, as the other capture tests set up. */
    const html = join(game, 'index.html');
    const source = readFileSync(html, 'utf8');
    const script = source.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
    if (!script) throw new Error('fixture script missing');
    writeFileSync(
      join(game, 'fixture.js'),
      script +
        `\nconst keyCanvas = document.createElement('canvas'); ${windowKeys ? '' : 'keyCanvas.tabIndex = 0;'} keyCanvas.style.cssText = 'position:absolute;width:1px;height:1px'; document.body.append(keyCanvas); ${windowKeys ? 'window' : 'keyCanvas'}.addEventListener('keydown', e => { if (e.code === 'Space') document.querySelector('#canvas').style.background = 'linear-gradient(90deg, red 60%, #800000 100%)'; }); document.querySelector('#canvas').addEventListener('pointerdown', () => { document.querySelector('#canvas').style.background = 'linear-gradient(90deg, red 60%, #800000 100%)'; });`,
    );
    writeFileSync(
      html,
      source.replace(/<script type="module">[\s\S]*?<\/script>/, '<script type="module" src="fixture.js"></script>'),
    );
    const manifestFile = join(game, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as Record<string, unknown>;
    writeFileSync(manifestFile, JSON.stringify({ ...manifest, scenarios: declared }));
    // eslint-disable-next-line no-restricted-properties -- the browser test harness reads its own GL switch
    const software = process.env.GM_VERIFY_SOFTWARE_GL === '1' ? '1' : '0';
    const args = [
      runner,
      game,
      join(root, 'shots'),
      '[]',
      '0',
      video ? '1' : '0',
      software,
      '--test-fast',
      '',
      scenario,
      input,
    ];
    return await exec(process.execPath, args, { timeout: 240_000 }).then(
      ({ stderr }) => ({
        ok: true,
        stderr,
        image: readFileSync(join(root, 'shots/play-390x844.png')),
        clip: video ? readFileSync(join(root, 'shots/motion-390x844.mp4')) : undefined,
      }),
      (error: { stderr?: string }) => ({ ok: false, stderr: error.stderr ?? '', image: undefined, clip: undefined }),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/* Kevin, #1281: agents verify through the scenario a review plays. A name the build does not declare boots the title,
   so a capture of it must fail rather than pass on the wrong screen. */
it('fails a capture whose scenario the build does not declare', async () => {
  const undeclared = await capture('wave-9', ['wave-3']);
  expect(undeclared.ok).toBe(false);
  expect(undeclared.stderr).toContain('scenario "wave-9" is not declared by this build (declared: wave-3)');

  const declared = await capture('wave-3', ['wave-3']);
  expect(declared.stderr).not.toContain('is not declared by this build');
}, 600_000);

it('captures the result of a real key in the game frame', async () => {
  const before = await capture('wave-3', ['wave-3']);
  const after = await capture('wave-3', ['wave-3'], 'key:Space,wait:100');
  const tapped = await capture('wave-3', ['wave-3'], 'tap:40:40,wait:100');
  const windowKey = await capture('wave-3', ['wave-3'], 'key:Space,wait:100', false, true);
  expect(before.ok).toBe(true);
  expect(after.ok).toBe(true);
  expect(tapped.ok).toBe(true);
  expect(windowKey.ok).toBe(true);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  try {
    const page = await browser.newPage();
    const redPixels = async (image: Buffer) =>
      page.evaluate(async (data) => {
        const img = new Image();
        img.src = `data:image/png;base64,${data}`;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        const pixels = ctx.getImageData(0, 0, img.width, img.height).data;
        let red = 0;
        for (let i = 0; i < pixels.length; i += 4)
          if (pixels[i]! > 240 && pixels[i + 1]! < 10 && pixels[i + 2]! < 10) red++;
        return red;
      }, image.toString('base64'));
    expect(await redPixels(before.image!)).toBeLessThan(1000);
    expect(await redPixels(after.image!)).toBeGreaterThan(10000);
    expect(await redPixels(tapped.image!)).toBeGreaterThan(10000);
    expect(await redPixels(windowKey.image!)).toBeGreaterThan(10000);
  } finally {
    await browser.close();
  }
}, 600_000);

it.skipIf(!hasFfmpeg())(
  'records the key result in the MP4 (requires ffmpeg)',
  async () => {
    const result = await capture('wave-3', ['wave-3'], 'key:Space,wait:1000', true);
    expect(result.ok, result.stderr).toBe(true);
    const root = mkdtempSync(join(tmpdir(), 'gm-input-video-'));
    try {
      const clip = join(root, 'clip.mp4');
      writeFileSync(clip, result.clip!);
      const pixels = execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-ss',
        '1',
        '-i',
        clip,
        '-frames:v',
        '1',
        '-vf',
        'scale=40:80',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        'pipe:1',
      ]);
      let red = 0;
      for (let i = 0; i < pixels.length; i += 3)
        if (pixels[i]! > 150 && pixels[i + 1]! < 40 && pixels[i + 2]! < 40) red++;
      expect(red).toBeGreaterThan(100);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  300_000,
);
