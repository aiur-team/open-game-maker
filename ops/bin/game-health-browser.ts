import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function runHealthBrowser(gm: string[], command: string[], repo: string) {
  const root = process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa');
  return spawnSync(
    'flock',
    ['-x', join(root, 'game-health-browser.lock'), 'timeout', '--kill-after=30', '540', gm[0]!, ...command],
    {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, OGM_QA_SINGLE_BROWSER: '1' },
    },
  );
}
