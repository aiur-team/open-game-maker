import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderDaemonFiles } from '@ogm/game-repo-template';

// The `before_remove` block of the rendered hooks file, unindented.
export function beforeRemove(): string {
  const [, block = ''] = renderDaemonFiles().hooks.split('before_remove: |\n');
  return block.replace(/^ {2}/gmu, '');
}

export function beforeRun(): string {
  const [, block = ''] = renderDaemonFiles().hooks.split('before_run: |\n');
  return block.split('before_remove: |\n')[0]!.replace(/^ {2}/gmu, '');
}

export function writeRepoSettings(dir: string): void {
  writeFileSync(join(dir, '.gitignore'), 'dist/\n.gm/\n.test-bin/\n');
  // A machine's global pnpm can differ from the fixture's pin. Run the installed one; never download another mid-test.
  writeFileSync(join(dir, '.npmrc'), 'manage-package-manager-versions=false\n');
}
