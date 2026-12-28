import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const deploy = fileURLToPath(new URL('../tools/deploy.sh', import.meta.url));
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'site-deploy-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('does not ship the invite form while Netlify would drop its requests', () => {
  for (const folder of ['tools', 'factory', 'bin']) mkdirSync(join(root, folder));
  cpSync(deploy, join(root, 'tools/deploy.sh'));
  writeFileSync(join(root, '.netlify-site-id'), 'site');
  writeFileSync(join(root, 'factory/index.html'), '<form data-netlify="true"></form>');
  writeFileSync(
    join(root, 'bin/netlify'),
    '#!/bin/sh\necho "{\\"processing_settings\\":{\\"ignore_html_forms\\":$OFF}}"\n',
  );
  chmodSync(join(root, 'bin/netlify'), 0o755);
  const run = (off: string) =>
    spawnSync('bash', [join(root, 'tools/deploy.sh')], {
      encoding: 'utf8',
      // eslint-disable-next-line no-restricted-properties -- the script finds jq on the caller's PATH.
      env: { PATH: `${join(root, 'bin')}:${process.env.PATH}`, OFF: off },
    });
  expect(run('true')).toMatchObject({ status: 1, stderr: expect.stringContaining('Enable form detection') });
  // With detection on it goes on, and stops at the next thing this folder lacks.
  expect(run('false').stderr).toContain('tools/redirects.mjs');
});
