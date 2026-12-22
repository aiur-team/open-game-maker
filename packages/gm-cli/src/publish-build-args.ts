/** Keep local CI and the publisher on the same production build arguments. */
export function publishBuildArgs(script: string, standalone: boolean, npmRecipe: boolean): string[] {
  const args = ['run', 'build'];
  const extra = [
    ...(script.includes('--base') ? [] : ['--base=./']),
    ...(script.includes('--mode') ? [] : ['--mode=published']),
  ];
  if (!npmRecipe && extra.length) args.push(...(standalone ? extra : ['--', ...extra]));
  return args;
}
