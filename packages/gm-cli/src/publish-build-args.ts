/**
 * What `pnpm run build` or `npm run build` of a game gets, in every place that builds one for players or a preview. The
 * options stand without a `--`: pnpm hands that on to the script, and Vite then ignores every option after it (#5297).
 */
export function publishBuildArgs(script: string, npmRecipe = false): string[] {
  if (npmRecipe) return ['run', 'build'];
  return [
    'run',
    'build',
    ...(script.includes('--base') ? [] : ['--base=./']),
    ...(script.includes('--mode') ? [] : ['--mode=published']),
  ];
}
