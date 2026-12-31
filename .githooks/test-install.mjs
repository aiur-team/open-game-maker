import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const repo = mkdtempSync(join(tmpdir(), 'ogm-hook-install-'));
try {
  execFileSync('git', ['init', '-q', repo]);
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  mkdirSync(join(repo, 'scripts'));
  mkdirSync(join(repo, '.githooks'));
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ private: true, scripts: { prepare: scripts.prepare } }));
  writeFileSync(join(repo, 'scripts/install-hooks.mjs'), readFileSync(join(root, 'scripts/install-hooks.mjs')));
  for (const name of ['pre-commit', 'pre-push'])
    writeFileSync(join(repo, '.githooks', name), readFileSync(join(root, '.githooks', name)));
  execFileSync('pnpm', ['install', '--ignore-workspace'], { cwd: repo, stdio: 'inherit' });
  const hooksPath = execFileSync('git', ['config', '--get', 'core.hooksPath'], { cwd: repo, encoding: 'utf8' }).trim();
  /* A relative path would leave worktrees on older branches without the hooks. */
  if (!isAbsolute(hooksPath)) throw new Error(`Unexpected hooks path: ${hooksPath}`);
  for (const name of ['pre-commit', 'pre-push']) accessSync(join(hooksPath, name), constants.X_OK);
  process.stdout.write('install script gives every worktree the hooks\n');
} finally {
  rmSync(repo, { recursive: true, force: true });
}
