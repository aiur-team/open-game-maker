import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { launch } from '@ogm/gm-verify';
import { buildFingerprint } from '../src/look/parity-build.js';
import { APP_BUILD_RECEIPT } from '../src/look/parity-app-build.js';
import { trackAppRequests } from '../src/look/parity-app-live.js';
import { captureDesign, serveDesign } from '../src/look/parity-design.js';
import { cleanHead } from '../src/look/run-provenance.js';
import { gm, tempDir } from './helpers.js';

const style = '<style>body{margin:0;background:#eee}header{height:40px}button{width:70px;height:30px}</style>';
const controls =
  '<header class="new-game-head">Genre</header><div class="new-option-grid"><button aria-pressed="false">Adventure</button><button aria-pressed="false">RPG</button></div>';

function setup(extra = '', appStyle = style, appExtra = '') {
  const root = tempDir('gm-parity-app-browser-');
  const write = (path: string, value: string) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), value);
  };
  write(
    'apps/web/design-parity/screens.json',
    JSON.stringify({
      screens: {
        'new-game': {
          source: 'design.html',
          route: '/new',
          fixture: 'new-game',
          fonts: [],
          viewports: ['390x844'],
          implementation: ['apps/web/src/'],
          resources: [],
          parts: {
            header: { design: '.new-game-head', live: '.new-game-head' },
            choices: { design: '.new-option-grid', live: '.new-option-grid' },
          },
        },
      },
    }),
  );
  write('design.html', `${style}${controls}${extra}`);
  write('.gitignore', 'look/\nassets-local\ndist/\n');
  write(
    'apps/web/dist/index.html',
    `${appStyle}<script>fetch('/auth/get-session').then(r => r.json()).then(session => { if (session.user.id === 'u1') { document.body.innerHTML = ${JSON.stringify(controls + appExtra)}; document.querySelectorAll('button').forEach(button => button.onclick = () => button.setAttribute('aria-pressed', 'true')); } });</script>`,
  );
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: root,
      stdio: 'ignore',
    });
  git('init');
  // dist/ is ignored globally on some hosts; the tiny test app is intentional fixture input.
  git('add', '-f', 'apps/web/dist/index.html');
  git('add', '.');
  git('commit', '-m', 'fixture');
  recordBuild(root);
  return root;
}

function recordBuild(root: string) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const dir = join(root, 'apps/web/dist');
  writeFileSync(
    join(dir, APP_BUILD_RECEIPT),
    JSON.stringify({
      version: 1,
      head,
      distHash: buildFingerprint(dir, APP_BUILD_RECEIPT),
    }),
  );
}

function commit(root: string) {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-m', 'change'], {
    cwd: root,
    stdio: 'ignore',
  });
}

async function run(root: string) {
  const result = await gm(['design', 'parity', '--app', '--screen', 'new-game', '--out', 'look/parity'], { cwd: root });
  const report = JSON.parse(readFileSync(join(root, 'look/parity/parity.json'), 'utf8'));
  return { result, report };
}

it('captures the app route without a game frame and compares each supported viewport', async () => {
  const root = setup();
  try {
    const { result, report } = await run(root);
    expect(result.code, result.out.join('\n')).toBe(0);
    expect(report).toMatchObject({
      app: true,
      screen: 'new-game',
      route: '/new',
      pass: true,
      errors: [],
      notDesigned: ['844x390'],
      frames: [{ width: 390, height: 844, pass: true, parts: { header: { pass: true }, choices: { pass: true } } }],
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('captures the logo step once the fixture has posted for ready logos', async () => {
  const root = setup();
  try {
    const logo =
      '<header class="new-logo-head">Logo</header><div class="new-option-grid"><button aria-label="Logo option 1" aria-pressed="true">A</button></div>';
    writeFileSync(join(root, 'design.html'), `${style}${logo}`);
    writeFileSync(
      join(root, 'apps/web/dist/index.html'),
      `${style}<script>fetch('/api/v1/new-game/logos', { method: 'POST' }).then(r => r.json()).then(body => { if (body.status === 'ready' && body.options.length === 2) document.body.innerHTML = ${JSON.stringify(logo)}; });</script>`,
    );
    const path = join(root, 'apps/web/design-parity/screens.json');
    const inventory = JSON.parse(readFileSync(path, 'utf8'));
    inventory.screens['new-game-logo'] = {
      ...inventory.screens['new-game'],
      route: '/new?step=logo',
      fixture: 'new-game-logo',
      parts: { header: { design: '.new-logo-head', live: '.new-logo-head' } },
    };
    delete inventory.screens['new-game'];
    writeFileSync(path, JSON.stringify(inventory));
    commit(root);
    recordBuild(root);
    const result = await gm(['design', 'parity', '--app', '--screen', 'new-game-logo', '--out', 'look/parity'], {
      cwd: root,
    });
    const report = JSON.parse(readFileSync(join(root, 'look/parity/parity.json'), 'utf8'));
    expect(result.code, result.out.join('\n')).toBe(0);
    expect(report).toMatchObject({ pass: true, errors: [], frames: [{ parts: { header: { pass: true } } }] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('reports visual differences separately from tool errors', async () => {
  const root = setup('', style.replace('#eee', '#111'));
  try {
    const { result, report } = await run(root);
    expect(result.code).toBe(1);
    expect(report).toMatchObject({ pass: false, errors: [], frames: [{ image: { pass: false } }] });
    expect(result.out.join('\n')).toContain('off design: 390x844');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('reports a pending approved design update even when the current export matches', async () => {
  const root = setup();
  try {
    const path = join(root, 'apps/web/design-parity/screens.json');
    const inventory = JSON.parse(readFileSync(path, 'utf8'));
    inventory.screens['new-game'].pendingDesignUpdate = 'The approved capacity indicator is awaiting export.';
    writeFileSync(path, JSON.stringify(inventory));
    commit(root);
    recordBuild(root);
    const { result, report } = await run(root);
    expect(result.code).toBe(1);
    expect(report).toMatchObject({ pass: false, frames: [{ pass: true }] });
    expect(report.errors).toContain(
      'app design source needs an approved update: The approved capacity indicator is awaiting export.',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('reports missing design assets instead of passing the image comparison', async () => {
  const root = setup('<img src="missing.png" alt="">');
  try {
    const { result, report } = await run(root);
    expect(result.code).toBe(1);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('design resource returned HTTP 404: /missing.png');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('does not attest a design resource that exists only in ignored local files', async () => {
  const root = setup('<img src="/hidden.png" style="display:none" alt="">');
  try {
    const ignore = join(root, '.gitignore');
    writeFileSync(ignore, `${readFileSync(ignore, 'utf8')}hidden.png\n`);
    commit(root);
    await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } })
      .png()
      .toFile(join(root, 'hidden.png'));
    recordBuild(root);
    const { result, report } = await run(root);
    expect(result.code).toBe(1);
    expect(report.pass).toBe(false);
    expect(report.errors).toContain('design resource is not committed: /hidden.png');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('replaces a stale report with a failed report when capture cannot start', async () => {
  const root = setup();
  try {
    const out = join(root, 'look/parity');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'parity.json'), JSON.stringify({ pass: true }));
    rmSync(join(root, 'apps/web/dist/index.html'));
    const { result, report } = await run(root);
    expect(result.code).toBe(1);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('capture error:');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('fails an otherwise matching capture when the app build belongs to an earlier head', async () => {
  const root = setup();
  try {
    writeFileSync(join(root, 'change.txt'), 'new source');
    commit(root);
    const { result, report } = await run(root);
    expect(result.code).toBe(1);
    expect(report).toMatchObject({ pass: false, buildVerified: false, frames: [{ pass: true }] });
    expect(report.errors.join('\n')).toContain('app build is not verified for this head');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('replaces a stale report when the inventory entry becomes invalid', async () => {
  const root = setup();
  try {
    const out = join(root, 'look/parity');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'parity.json'), JSON.stringify({ pass: true }));
    writeFileSync(join(root, 'apps/web/design-parity/screens.json'), JSON.stringify({ screens: {} }));
    const { result, report } = await run(root);
    expect(result.code).toBe(1);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('app screen has no approved design source');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('rejects an escaping design symlink before reading or hashing its target', async () => {
  const root = setup();
  const outside = mkdtempSync(join(tmpdir(), 'gm-parity-private-'));
  try {
    writeFileSync(join(outside, 'private.html'), 'private design data');
    rmSync(join(root, 'design.html'));
    symlinkSync(join(outside, 'private.html'), join(root, 'design.html'));
    commit(root);
    recordBuild(root);
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.sourceHash).toBeNull();
    expect(report.errors.join('\n')).toContain('capture error:');
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

it('rejects a design source explicitly inside the host-local library', async () => {
  const root = setup();
  const outside = mkdtempSync(join(tmpdir(), 'gm-parity-private-'));
  try {
    writeFileSync(join(outside, 'private.html'), 'private design data');
    symlinkSync(outside, join(root, 'assets-local'));
    const path = join(root, 'apps/web/design-parity/screens.json');
    const inventory = JSON.parse(readFileSync(path, 'utf8'));
    inventory.screens['new-game'].source = 'assets-local/private.html';
    writeFileSync(path, JSON.stringify(inventory));
    commit(root);
    recordBuild(root);
    const { report } = await run(root);
    expect(report.sourceHash).toBeNull();
    expect(report.errors.join('\n')).toContain('app design source is in the host-local asset library');
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

it('blocks a host-local image before it can appear in the comparison sheet', async () => {
  const root = setup(
    '<img src="/assets-local/private.png" style="position:fixed;left:200px;top:200px;width:30px;height:30px">',
  );
  const outside = mkdtempSync(join(tmpdir(), 'gm-parity-private-'));
  try {
    await sharp({ create: { width: 30, height: 30, channels: 3, background: '#ff0000' } })
      .png()
      .toFile(join(outside, 'private.png'));
    symlinkSync(outside, join(root, 'assets-local'));
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('app design requested host-local assets');
    expect(Object.keys(report.assets)).not.toContain('/assets-local/private.png');
    const pixels = await sharp(join(root, 'look/parity', report.frames[0].sheet))
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const at = ((230 + 10) * pixels.info.width + 210) * pixels.info.channels;
    expect([...pixels.data.subarray(at, at + 3)]).not.toEqual([255, 0, 0]);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

it('reports undecodable design images and design script errors', async () => {
  const root = setup('<img src="bad.png"><script>throw new Error("design fixture failed")</script>');
  try {
    writeFileSync(join(root, 'bad.png'), 'not an image');
    commit(root);
    recordBuild(root);
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('design image failed to decode: /bad.png');
    expect(report.errors.join('\n')).toContain('design error: design fixture failed');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('reports a broken font and an unavailable requested font instead of accepting fallback text', async () => {
  const root = setup(
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bungee"><style>@font-face{font-family:Broken;src:url(/bad.ttf)}.broken{font-family:Broken}.missing{font-family:Bungee}</style><p class="broken">Bad font</p><p class="missing">Unavailable font</p>',
  );
  try {
    writeFileSync(join(root, 'bad.ttf'), 'not a font');
    mkdirSync(join(root, 'apps/web/design-parity/fonts'), { recursive: true });
    writeFileSync(join(root, 'apps/web/design-parity/fonts/fonts.css'), '/* fixture fonts */');
    commit(root);
    recordBuild(root);
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('font failed to load: Broken');
    expect(report.errors.join('\n')).toContain('offline font unavailable: bungee');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('rejects a matching pair of broken inline images', async () => {
  const broken = '<img src="data:image/png;base64,AAAA" style="width:20px;height:20px">';
  const root = setup(broken, style, broken);
  try {
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('design visible image failed to decode');
    expect(report.errors.join('\n')).toContain('app visible image failed to decode');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('detects a required font missing from the offline stylesheet', async () => {
  const fontStyle =
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fredoka"><style>body{margin:0;background:#eee;font-family:Fredoka}header{height:40px}button{width:70px;height:30px}</style>';
  const root = setup('', fontStyle);
  try {
    writeFileSync(join(root, 'design.html'), `${fontStyle}${controls}`);
    const path = join(root, 'apps/web/design-parity/screens.json');
    const inventory = JSON.parse(readFileSync(path, 'utf8'));
    inventory.screens['new-game'].fonts = ['Fredoka'];
    writeFileSync(path, JSON.stringify(inventory));
    mkdirSync(join(root, 'apps/web/design-parity/fonts'), { recursive: true });
    writeFileSync(join(root, 'apps/web/design-parity/fonts/fonts.css'), '/* no font faces */');
    commit(root);
    recordBuild(root);
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('required font unavailable: Fredoka');
    expect(report.errors.join('\n')).toContain('app required font unavailable: Fredoka');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('detects a used offline font even when its stylesheet was omitted', async () => {
  const fontStyle =
    '<style>body{margin:0;background:#eee;font-family:Fredoka}header{height:40px}button{width:70px;height:30px}</style>';
  const root = setup('', fontStyle);
  try {
    writeFileSync(join(root, 'design.html'), `${fontStyle}${controls}`);
    commit(root);
    recordBuild(root);
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('offline font unavailable: fredoka');
    expect(report.errors.join('\n')).toContain('app offline font unavailable: fredoka');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('rejects an image with valid headers and corrupt pixel data', async () => {
  const root = setup('<img src="bad-pixels.png" style="width:12px;height:12px">');
  try {
    const png = await sharp({ create: { width: 12, height: 12, channels: 3, background: '#ff0000' } })
      .png()
      .toBuffer();
    const position = png.indexOf(Buffer.from('IDAT')) + 6;
    png[position] = png[position]! ^ 0xff;
    await expect(sharp(png).raw().toBuffer()).rejects.toThrow();
    writeFileSync(join(root, 'bad-pixels.png'), png);
    commit(root);
    recordBuild(root);
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('design image failed to decode: /bad-pixels.png');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('keeps game design capture responsive to a malformed escaped resource URL', async () => {
  const root = setup('<img src="/bad%zz.png" style="width:20px;height:20px">');
  const server = await serveDesign(root);
  const browser = await launch(true, true);
  try {
    const capture = await captureDesign(browser, new URL('/design.html', server.url).href, 390, 844);
    expect(capture.assetsVerified).toBe(false);
    expect(capture.errors.join('\n')).toContain('design resource returned HTTP 404');
    const strict = await captureDesign(browser, new URL('/design.html', server.url).href, 390, 844, undefined, {
      strictResources: true,
    });
    expect(strict.errors).toContain('invalid design resource path');
  } finally {
    await browser.close();
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('does not let a successful request hide a different or later cancelled API request', async () => {
  const browser = await launch(true, true);
  try {
    for (const mode of ['different-query', 'later-cancellation', 'successful-retry', 'overlapping-retry'] as const) {
      const page = await browser.newPage();
      const errors = new Set<string>();
      const finish = trackAppRequests(page, errors);
      let calls = 0;
      await page.route('**/api/v1/games?*', async (route) => {
        calls += 1;
        const abort =
          mode === 'different-query'
            ? route.request().url().includes('one')
            : mode === 'later-cancellation'
              ? calls === 2
              : calls === 1;
        if (abort) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          await route.abort('aborted');
        } else await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
      });
      await page.setContent('<p>fixture</p>');
      await page.evaluate(async (selected) => {
        const one = 'http://127.0.0.1:9/api/v1/games?one';
        const two = selected === 'different-query' ? 'http://127.0.0.1:9/api/v1/games?two' : one;
        const get = (url: string) => fetch(url).then((response) => response.text());
        if (selected === 'overlapping-retry') await Promise.allSettled([get(one), get(two)]);
        else {
          await get(one).catch(() => {});
          await get(two).catch(() => {});
        }
      }, mode);
      finish();
      expect([...errors]).toEqual(
        mode === 'successful-retry' || mode === 'overlapping-retry' ? [] : ['app request failed: /api/v1/games'],
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

it('does not treat successful headers as a completed API response', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'application/json' });
    response.write('{"unfinished":');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await launch(true, true);
  try {
    const page = await browser.newPage();
    const errors = new Set<string>();
    const finish = trackAppRequests(page, errors);
    await page.setContent('<p>fixture</p>');
    const failed = page.waitForEvent('requestfailed');
    const port = (server.address() as AddressInfo).port;
    await page.evaluate(async (url) => {
      const controller = new AbortController();
      const response = await fetch(url, { signal: controller.signal });
      controller.abort();
      await response.text().catch(() => {});
    }, `http://127.0.0.1:${port}/api/v1/games?partial`);
    await failed;
    finish();
    expect([...errors]).toEqual(['app request failed: /api/v1/games']);
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('rejects duplicate part selectors rather than dropping a declared comparison', async () => {
  const root = setup();
  try {
    const path = join(root, 'apps/web/design-parity/screens.json');
    const inventory = JSON.parse(readFileSync(path, 'utf8'));
    inventory.screens['new-game'].parts.choices = { design: '.new-game-head', live: '.new-game-head' };
    writeFileSync(path, JSON.stringify(inventory));
    commit(root);
    recordBuild(root);
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('part choices matched an already mapped element');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('rejects matching inline CSS backgrounds that cannot be verified', async () => {
  const badStyle = style.replace('background:#eee', 'background:#eee url(data:image/png;base64,AAAA)');
  const root = setup('', badStyle);
  try {
    writeFileSync(join(root, 'design.html'), `${badStyle}${controls}`);
    commit(root);
    recordBuild(root);
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('design inline CSS image cannot be verified');
    expect(report.errors.join('\n')).toContain('app inline CSS image cannot be verified');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('detects inline backgrounds on visible pseudo-elements of zero-sized hosts', async () => {
  const badStyle = `${style}<style>.zero{position:absolute;width:0;height:0}.zero::before{content:'';position:absolute;width:50px;height:50px;background:url(data:image/png;base64,AAAA)}</style>`;
  const extra = '<div class="zero"></div>';
  const root = setup(extra, badStyle, extra);
  try {
    writeFileSync(join(root, 'design.html'), `${badStyle}${controls}${extra}`);
    commit(root);
    recordBuild(root);
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('design inline CSS image cannot be verified');
    expect(report.errors.join('\n')).toContain('app inline CSS image cannot be verified');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('rejects matching inline images even when their corrupted pixels have valid dimensions', async () => {
  const png = await sharp({ create: { width: 12, height: 12, channels: 3, background: '#ff0000' } })
    .png()
    .toBuffer();
  const position = png.indexOf(Buffer.from('IDAT')) + 6;
  png[position] = png[position]! ^ 0xff;
  const data = `<img src="data:image/png;base64,${png.toString('base64')}" style="width:12px;height:12px">`;
  const root = setup(data, style, data);
  try {
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('design inline image cannot be verified');
    expect(report.errors.join('\n')).toContain('app inline image cannot be verified');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('rejects inline images embedded in visible SVG artwork', async () => {
  const data =
    '<svg width="20" height="20"><image href="data:image/png;base64,AAAA" width="20" height="20"></image></svg>';
  const root = setup(data, style, data);
  try {
    const { report } = await run(root);
    expect(report.pass).toBe(false);
    expect(report.errors.join('\n')).toContain('design inline image cannot be verified');
    expect(report.errors.join('\n')).toContain('app inline image cannot be verified');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const realRoot = fileURLToPath(new URL('../../..', import.meta.url));
it.skipIf(!cleanHead(realRoot))(
  'captures the registered app route against its approved offline canvas (requires a clean checkout)',
  async () => {
    const root = realRoot;
    const out = mkdtempSync(join(tmpdir(), 'gm-real-app-parity-'));
    try {
      const built = await gm(['design', 'app-build'], { cwd: root });
      expect(built.code, built.err.join('\n')).toBe(0);
      const result = await gm(['design', 'parity', '--app', '--screen', 'new-game', '--out', out], { cwd: root });
      const report = JSON.parse(readFileSync(join(out, 'parity.json'), 'utf8'));
      expect(result.code).toBe(report.pass ? 0 : 1);
      expect(report.errors, result.out.join('\n')).toEqual([]);
      expect(report).toMatchObject({
        app: true,
        screen: 'new-game',
        route: '/new',
        source: 'docs/design/ux-canvas/project/NgGenre.dc.html',
        dirty: false,
        buildVerified: true,
        notDesigned: ['844x390'],
        assets: {
          '/docs/design/ux-canvas/project/support.js': expect.stringMatching(/^[a-f0-9]{64}$/),
          '/docs/design/ux-canvas/project/glass.css': expect.stringMatching(/^[a-f0-9]{64}$/),
          '/docs/design/ux-canvas/project/catalogue.css': expect.stringMatching(/^[a-f0-9]{64}$/),
          '/apps/web/design-parity/fonts/Fredoka.ttf': expect.stringMatching(/^[a-f0-9]{64}$/),
          '/apps/web/design-parity/fonts/Nunito.ttf': expect.stringMatching(/^[a-f0-9]{64}$/),
        },
        frames: [
          {
            width: 390,
            height: 844,
            parts: {
              capacity: { expected: { w: expect.any(Number) }, actual: { w: expect.any(Number) } },
            },
            sheet: 'parity-new-game-390x844.png',
          },
        ],
      });
      await expect(sharp(join(out, report.frames[0].sheet)).metadata()).resolves.toMatchObject({
        width: 780,
        height: 874,
      });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  900_000,
);
