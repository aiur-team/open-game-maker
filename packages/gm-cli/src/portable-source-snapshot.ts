const omittedEntries = new Set(['.git', '.gm', 'assets-local', 'dist', 'export', 'node_modules']);

/** Generated outputs and dependencies are rebuilt or resolved separately from copied game source. */
export function excludedFromPortableSnapshot(projectPath: string): boolean {
  return (
    projectPath.split('/').some((part) => omittedEntries.has(part)) ||
    /^public\/(?:a|assets)(?:\/|$)/u.test(projectPath)
  );
}
