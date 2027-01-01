import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const from = (path: string) => fileURLToPath(new URL(path, import.meta.url));
let checkout: string;
let root: string;
beforeEach(() => {
  checkout = mkdtempSync(join(tmpdir(), 'site-deploy-'));
  root = join(checkout, 'apps/site');
  for (const folder of ['tools', 'factory', 'bin']) mkdirSync(join(root, folder), { recursive: true });
  cpSync(from('../tools/deploy.sh'), join(root, 'tools/deploy.sh'));
  cpSync(from('../../../ops/bin/cost-stop.sh'), join(checkout, 'ops/bin/cost-stop.sh'));
  writeFileSync(join(root, '.netlify-site-id'), 'site');
  writeFileSync(join(root, 'factory/index.html'), '<form data-netlify="true"></form>');
  writeFileSync(
    join(root, 'bin/netlify'),
    '#!/bin/sh\necho "{\\"processing_settings\\":{\\"ignore_html_forms\\":$OFF}}"\n',
  );
  chmodSync(join(root, 'bin/netlify'), 0o755);
});
afterEach(() => rmSync(checkout, { recursive: true, force: true }));

const run = (off: string, ...args: string[]) =>
  spawnSync('bash', [join(root, 'tools/deploy.sh'), ...args], {
    encoding: 'utf8',
    env: {
      // eslint-disable-next-line no-restricted-properties -- the script finds jq on the caller's PATH.
      PATH: `${join(root, 'bin')}:${process.env.PATH}`,
      OFF: off,
      OGM_COST_STOPS_FILE: join(checkout, 'cost-stops.json'),
    },
  });

it('does not ship the invite form while Netlify would drop its requests', () => {
  expect(run('true')).toMatchObject({ status: 1, stderr: expect.stringContaining('Enable form detection') });
  // With detection on it goes on, and stops at the next thing this folder lacks.
  expect(run('false').stderr).toContain('tools/redirects.mjs');
});

it('uploads nothing while an admin has stopped Netlify, but still makes a free draft (#3721)', () => {
  writeFileSync(join(checkout, 'cost-stops.json'), JSON.stringify({ stopped: ['netlify'] }));
  expect(run('false')).toMatchObject({ status: 1, stderr: expect.stringContaining('paused by an admin') });
  expect(run('false', '--draft').stderr).toContain('tools/redirects.mjs');
});
