import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

function verify(scenario) {
  const temp = mkdtempSync(join(tmpdir(), 'ogm-verify-proto-'));
  const project = join(temp, 'project');
  mkdirSync(project);
  const missing = scenario === 'missing';
  const menu = scenario === 'empty-menu';
  const variant = scenario === 'variant-menu';
  writeFileSync(
    join(project, 'prototype-links.json'),
    JSON.stringify({
      screens: variant
        ? [{ board: 'PauseMenu', variants: { landscape: 'PauseLandscape' } }]
        : [{ board: missing ? 'Missing' : 'Main' }],
      entry: variant ? 'PauseMenu' : 'Main',
      redirects: {},
      links: variant
        ? {
            PauseMenu: [
              { sel: 'a', text: 'Controls', to: 'Other' },
              { sel: 'a', text: 'Saves', to: 'Other' },
            ],
          }
        : menu
          ? {}
          : { Main: [{ area: 'all', to: 'Other' }] },
    }),
  );
  writeFileSync(join(project, 'canvas-meta.json'), JSON.stringify({ v: 3, pages: [], notes: {} }));
  mkdirSync(join(temp, 'boards'));
  const menuPreview = '<script data-menu-preview></script>';
  writeFileSync(join(project, 'Main.dc.html'), menu ? menuPreview : '');
  writeFileSync(join(project, 'PauseMenu.dc.html'), menuPreview);
  writeFileSync(join(project, 'PauseLandscape.dc.html'), menuPreview);
  writeFileSync(join(project, 'Other.dc.html'), '');
  const mock = join(temp, 'playwright-mock.cjs');
  writeFileSync(
    mock,
    `
const Module = require('node:module');
const load = Module._load;
Module._load = function (name, ...args) {
  if (name !== 'playwright') return load.call(this, name, ...args);
  const listeners = {};
  let first = true;
  let current = '';
  const page = {
    on(name, listener) { listeners[name] = listener; },
    async setViewportSize() {},
    async goto(url) {
      current = url;
      if (process.env.TEST_SCENARIO === 'runtime-error' || process.env.TEST_SCENARIO === 'ref-error') {
        const kind = process.env.TEST_SCENARIO === 'ref-error' ? 'ref' : 'render';
        listeners.console?.({ type: () => 'error', text: () => 'dc ' + kind + ' synthetic failure' });
      }
    },
    async waitForTimeout() {},
    async $$eval(selector) {
      if (process.env.TEST_SCENARIO === 'variant-menu') {
        if (selector === 'a[href]') return ['Other.dc.html'];
        if (selector === 'a') return current.includes('/PauseLandscape.dc.html') ? 0 : 1;
      }
      return [];
    },
    locator() { return { first() { return this; }, async count() { return 1; }, async click() {} }; },
    async waitForURL(pattern) {
      if (first && !pattern.test('http://127.0.0.1/project/SignIn.dc.html')) throw Error('wrong URL pattern');
      first = false;
    },
    async click() {},
    async screenshot() {},
  };
  return { chromium: { async launch(options) {
    if (!options.args.includes('--use-angle=swiftshader')) throw Error('software GL flag missing');
    return { async newPage() { return page; }, async close() {} };
  } } };
};
`,
  );
  return spawnSync(
    process.execPath,
    [
      '--require',
      mock,
      resolve('docs/design/ux-canvas/tools/verify-proto.mjs'),
      'http://127.0.0.1:8765',
      project,
      join(temp, 'shots'),
    ],
    { encoding: 'utf8', env: { ...process.env, GM_VERIFY_SOFTWARE_GL: '1', TEST_SCENARIO: scenario } },
  );
}

it('accepts a valid click-path pattern and reports success', () => {
  const result = verify('ok');
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('no problems');
});

it('fails when a board is missing', () => {
  const result = verify('missing');
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('missing board Missing');
});

it('fails when the canvas runtime catches a render error', () => {
  const result = verify('runtime-error');
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('dc render synthetic failure');
});

it('fails when the canvas runtime catches a ref error', () => {
  const result = verify('ref-error');
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('dc ref synthetic failure');
});

it('does not invent destinations for an empty More menu', () => {
  const result = verify('empty-menu');
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('dead end: Main');
});

it('fails when an inherited landscape menu link is missing despite another exit', () => {
  const result = verify('variant-menu');
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('PauseLandscape: hotspot a Controls matches nothing');
});
