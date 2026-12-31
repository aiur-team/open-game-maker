import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

/* One copy for all worktrees of the clone: git looks for a relative hooks path in the worktree that pushes, so one on an
   older branch would run its own older hooks, or none. */
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const hooks = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'ogm-hooks');
mkdirSync(hooks, { recursive: true });
for (const name of ['pre-commit', 'pre-push']) {
  /* Another worktree may be running the old copy. */
  const next = join(hooks, `${name}.${process.pid}`);
  copyFileSync(join('.githooks', name), next);
  chmodSync(next, 0o755);
  renameSync(next, join(hooks, name));
}
git('config', 'core.hooksPath', hooks);
if (git('config', '--get', 'core.hooksPath') !== hooks) throw new Error(`Git did not configure ${hooks} as the hooks path`);
