import { editorProblems, type GameManifest } from '@ogm/contracts';

/**
 * The text of `manifest.json`. Stops a build whose editor is declared wrong, with where and why; what is only untidy is
 * a warning.
 */
export function manifestSource(manifest: GameManifest, context: { warn?(message: string): void }): string {
  const problems = editorProblems(manifest, manifest.controls).map((problem) => ({
    ...problem,
    line: `${problem.path}: ${problem.message} (${problem.code})`,
  }));
  const errors = problems.filter(({ level }) => level === 'error').map(({ line }) => line);
  if (errors.length) throw new Error(`the editor this game declares is wrong:\n${errors.join('\n')}`);
  for (const { line } of problems) {
    if (context.warn) context.warn(`editor: ${line}`);
    else console.warn(`editor: ${line}`);
  }
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
