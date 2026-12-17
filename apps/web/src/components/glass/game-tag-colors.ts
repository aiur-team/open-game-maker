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
  'puzzle',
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

export function gameTagColor(key: string): string | undefined {
  return gameTagKeys.has(key) ? `var(--ogm-game-tag-${key})` : undefined;
}
