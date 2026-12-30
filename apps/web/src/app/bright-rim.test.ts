import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

const src = join(__dirname, '..');
const read = (file: string) => readFileSync(join(src, file), 'utf8');
const value = (file: string, name: string) =>
  new RegExp(`--${name}:([^;]+);`).exec(read(file).replace(/\s+/g, ''))?.[1];

/* The design check lets a 1px edge pass, so its colours are held here. */
it('has the approved edge, and the brighter one of 2026-12-16', () => {
  expect(value('glass-tokens.css', 'ogm-component-rim')).toBe(
    'linear-gradient(180deg,rgba(255,255,255,0.55),rgba(255,255,255,0.14)22%,rgba(0,0,0,0.22)50%,rgba(255,255,255,0.14)78%,rgba(255,255,255,0.45))',
  );
  // 72%, 18%, 32%, 18% and 68% as hex.
  expect(value('tokens.css', 'bright-rim')).toBe(
    'linear-gradient(180deg,#ffffffb8,#ffffff2e16%,#0000005250%,#ffffff2e84%,#ffffffad)',
  );
});

it('gives the brighter edge to Activity, the pause menu and the Menu button only', () => {
  const bright = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.css'))
    .flatMap((file) =>
      [...read(file).matchAll(/([^{}]*)\{[^{}]*var\(--bright-rim\)/g)].map(([, selector]) => selector!),
    )
    .flatMap((selector) => selector.replace(/\/\*[^]*?\*\//g, '').split(','))
    .map((selector) => selector.trim());
  expect(bright).toEqual([
    '.activity-screen',
    '.platform-pause-dialog:has(> .mf-head:not(.is-sub))',
    '.platform-pause-dialog.is-pause',
    '.studio-menu-button:not(.studio-back-button)',
  ]);
});
