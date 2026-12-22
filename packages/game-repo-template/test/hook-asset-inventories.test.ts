import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { renderDaemonFiles } from '../src/daemon-files.js';

it('uses the staged asset library and uploads the pinned inventories even if the build rewrites local copies', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'ogm-hook-inventory-'));
  const repo = join(scratch, 'repo');
  const game = join(repo, 'games', 'fixture');
  const host = join(scratch, 'host');
  const archive = join(scratch, 'build.tgz');
  const files = ['assets.lock.json', 'assets.inventory.json', 'loading-assets.json', 'host-media/assets.lock.json'];
  const env = {
    HOME: scratch,
    PATH: [host, ...(process.env.PATH ?? '').split(':').filter((part) => !part.includes('/.aiur-runtime/'))].join(':'),
    AIUR_HOOK_TICKET_IDENTIFIER: '12',
    OGM_HOOK_SECRET_FILE: join(host, 'hook-secret'),
    OGM_PUBLISH_STAGER: join(host, 'stager.cjs'),
    TEST_ARCHIVE: archive,
  };
  const writeCommand = (name: string, script: string) =>
    writeFileSync(join(host, name), `#!/bin/bash\nset -euo pipefail\n${script}\n`, { mode: 0o700 });
  try {
    mkdirSync(host);
    mkdirSync(join(game, 'host-media'), { recursive: true });
    writeFileSync(env.OGM_HOOK_SECRET_FILE, 'fixture secret');
    writeFileSync(join(game, 'package.json'), '{"scripts":{"build":"build","test":"test"}}');
    writeFileSync(join(game, '.gitignore'), ['.gm/', 'dist/', ...files].join('\n'));
    for (const file of files) writeFileSync(join(game, file), JSON.stringify({ original: file }));
    writeFileSync(
      env.OGM_PUBLISH_STAGER,
      `
const fs = require('node:fs'), path = require('node:path');
const source = process.argv[2], destination = process.argv[8];
if (destination) for (const file of ${JSON.stringify(files)}) {
  const target = path.join(destination, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(source, file), target);
}
`,
    );
    writeFileSync(join(host, 'publish-release-notes-helper.js'), 'console.log("{}")');
    writeCommand(
      'curl',
      `case "\${@: -1}" in
  */publish-context) echo '{"path":"games/fixture","visibility":"public","assetVisibility":"private","publishedSha":null,"publishedReleaseId":null,"publishedTag":null}' ;;
  */publish-checks) echo '{"id":"check","result":"passed"}' ;;
  */build)
    for arg in "$@"; do
      case "$arg" in @*) cp -- "\${arg#@}" "$TEST_ARCHIVE" ;; esac
    done
    echo 202 ;;
esac`,
    );
    writeCommand('codex', 'while [[ "$1" != -- ]]; do shift; done\nshift\nexec "$@"');
    writeCommand(
      'pnpm',
      `if [[ -z "\${OGM_PUBLISH_STAGED_ASSETS:-}" || "$OGM_PUBLISH_STAGED_ASSETS" != "$OGM_ASSETS_ROOT" ]]; then exit 1; fi
if [[ "$2" == build ]]; then
  mkdir dist
  echo '<!doctype html>' > dist/index.html
  ${files.map((file) => `echo '{}' > '${file}'`).join('\n  ')}
fi`,
    );

    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env });
    git('init', '-q');
    git('add', '-A');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'fixture');
    const script = parse(renderDaemonFiles().hooks).before_remove as string;
    execFileSync('bash', ['-c', script], { cwd: repo, env, stdio: 'pipe' });

    for (const file of files) {
      const contents = execFileSync('tar', ['-xOzf', archive, `./${file}`], { encoding: 'utf8' });
      expect(JSON.parse(contents)).toEqual({ original: file });
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 30_000);
