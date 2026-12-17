const gameTagKeys = new Set([
  'adventure',
  'battle',
  'bit16',
  'cool',
  'coop',
  'cozy',
  'cute',
  'dungeon',
  'epic',
  'forest',
  'funny',
  'ocean',
  'online',
  'platformer',
  'racing',
  'retro',
  'rpg',
  'shooter',
  'snow',
  'solo',
  'sports',
  'strategy',
  'toy3d',
  'versus',
]);

// Puzzle shares the New Game genre colour, which the opened-game board also uses (GamesOpen.dc.html:152).
const sharedTagColors: Record<string, string> = { puzzle: 'var(--option-puzzle)' };

export function gameTagColor(key: string): string | undefined {
  if (Object.hasOwn(sharedTagColors, key)) return sharedTagColors[key];
  return gameTagKeys.has(key) ? `var(--ogm-game-tag-${key})` : undefined;
}
