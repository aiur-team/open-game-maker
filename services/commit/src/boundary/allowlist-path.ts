/** Game-owned asset selection files outside its game directory. */
export function isGameAllowlistPath(path: string, gamePath: string): boolean {
  const match = /^games\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/u.exec(gamePath);
  return (
    match !== null &&
    [
      `docs/${match[1]}/assets.allow.json`,
      `docs/${match[1]}/assets.pack-rules.json`,
      `docs/${match[1]}/assets.dislikes.json`,
      `docs/${match[1]}/assets.scope.json`,
      `docs/${match[1]}/assets.decisions.json`,
    ].includes(path)
  );
}
