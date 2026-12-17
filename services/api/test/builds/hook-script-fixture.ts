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
