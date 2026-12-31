import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '@ogm/gm-verify';
import { expect, it } from 'vitest';
import { captureDesign, serveDesign } from '../src/look/parity-design.js';

it('shows the named page of a board that draws several side by side', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-parity-page-'));
  const page = (id: string) => `<div id="${id}" style="flex:none;width:390px;height:844px"><h1>${id}</h1></div>`;
  writeFileSync(
    join(dir, 'index.html'),
    `<body style="margin:0"><div style="display:flex;gap:24px;width:804px">${page('first')}${page('second')}</div>`,
  );
  const design = await serveDesign(dir);
  const browser = await launch(true, true);
  try {
    const shown = await captureDesign(browser, design.url, 390, 844, undefined, {
      page: '#second',
      parts: { page: '#second' },
    });
    expect(shown.parts.page).toEqual({ x: 0, y: 0, w: 390, h: 844 });
  } finally {
    await browser.close();
    await design.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('counts a missing picture of a prototype only on the page that shows it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-parity-page-'));
  writeFileSync(
    join(dir, 'index.html'),
    `<img hidden src="other-page.png"><img src="this-page.png" width="20" height="20">
     <i style="background:url(css.png)">x</i>`,
  );
  const design = await serveDesign(dir);
  const browser = await launch(true, true);
  try {
    const { errors, assetsVerified } = await captureDesign(browser, design.url, 390, 844, undefined, {
      state: { at: '', steps: [] },
    });
    expect(assetsVerified).toBe(false);
    expect(errors.sort()).toEqual([
      'design resource returned HTTP 404: /css.png',
      'design resource returned HTTP 404: /this-page.png',
    ]);
  } finally {
    await browser.close();
    await design.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
