/** Usage entries name source locations; multiple locations in one game count once. */
export function distinctGameCount(entries: readonly { game: string }[]): number {
  return new Set(entries.map((entry) => entry.game)).size;
}

/** A game using multiple assets in one pack or set still counts only once. */
export function distinctGameCountForAssets(assets: readonly { usedIn: readonly { game: string }[] }[]): number {
  return distinctGameCount(assets.flatMap((asset) => asset.usedIn));
}
