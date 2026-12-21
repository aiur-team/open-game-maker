import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const creatorPreferencesReference = 'references/creator-preferences.md';

export function installedPreferencePaths(cwd: string): { boundary: string; paths: string[] } {
  let boundary = realpathSync(cwd);
  try {
    boundary = realpathSync(
      execFileSync('git', ['rev-parse', '--show-toplevel'], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim(),
    );
  } catch {
    // A standalone command or fixture only checks its current directory.
  }
  const paths: string[] = [];
  let current = realpathSync(cwd);
  for (;;) {
    for (const root of ['.agents', '.claude', '.codex']) {
      const path = join(current, root, 'skills', 'gm-core', 'SKILL.md');
      if (!existsSync(path)) continue;
      const skill = readFileSync(path, 'utf8');
      paths.push(
        skill.includes(`](${creatorPreferencesReference})`) ? join(dirname(path), creatorPreferencesReference) : path,
      );
    }
    if (current === boundary || dirname(current) === current) break;
    current = dirname(current);
  }
  return { boundary, paths };
}
