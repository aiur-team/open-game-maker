import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildFingerprint } from '../src/look/parity-build.js';
import { APP_BUILD_RECEIPT } from '../src/look/parity-app-build.js';
import { gm, tempDir } from './helpers.js';

const style = '<style>body{margin:0;background:#eee}header{height:40px}button{width:70px;height:30px}</style>';
// The app marks every option of the chat with the same `data-part`; only the mapped parts have to be unique.
const logo =
  '<header class="new-logo-head">Logo</header><div data-part="logo-options"><button aria-label="Logo 1" aria-pressed="true">A</button></div>';
const appLogo = `${logo}<div data-part="logo-options"></div>`;

const composer =
  '<header class="new-logo-head">Logo</header><input aria-label="Describe your logo"><button id="send" aria-label="Send">&uarr;</button>';
const composerScript = `
const post = (json) => fetch('/api/v1/new-game/logos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }).then((r) => r.json());
post({ title: 'Cozy Adventure' });
document.getElementById('send').onclick = () => post({ messages: [document.querySelector('input').value] }).then((body) => {
  if (body.status === 'ready' && body.options.length === 2) document.body.innerHTML = LOGO;
});`;

it("captures the logo step once the fixture has sent the board's message and received ready logos", async () => {
  const root = tempDir('gm-parity-app-logo-');
  const write = (path: string, value: string) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), value);
  };
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: root,
      encoding: 'utf8',
    });
  try {
    write(
      'apps/web/design-parity/screens.json',
      JSON.stringify({
        screens: {
          'new-game-logo': {
            source: 'design.html',
            route: '/new?step=logo',
            fixture: 'new-game-logo',
            fonts: [],
            viewports: ['390x844'],
            implementation: ['apps/web/src/'],
            resources: [],
            parts: { header: { design: '.new-logo-head', live: '.new-logo-head' } },
          },
        },
      }),
    );
    write('design.html', `${style}${logo}`);
    write('.gitignore', 'look/\nassets-local\ndist/\n');
    // The fixture generates from the board's message; only that request is answered with two ready logos.
    write(
      'apps/web/dist/index.html',
      `${style}${composer}<script>${composerScript.replace('LOGO', JSON.stringify(appLogo))}</script>`,
    );
    git('init');
    git('add', '-f', 'apps/web/dist/index.html');
    git('add', '.');
    git('commit', '-m', 'fixture');
    const dist = join(root, 'apps/web/dist');
    writeFileSync(
      join(dist, APP_BUILD_RECEIPT),
      JSON.stringify({
        version: 1,
        head: git('rev-parse', 'HEAD').trim(),
        distHash: buildFingerprint(dist, APP_BUILD_RECEIPT),
      }),
    );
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
