export type Content = 'characters' | 'monsters' | 'environment' | 'items' | 'ui';

export const MONSTER_SUBJECTS = [
  'monster',
  'monsters',
  'orc',
  'orcs',
  'goblin',
  'goblins',
  'zombie',
  'zombies',
  'demon',
  'demons',
  'dragon',
  'dragons',
  'ogre',
  'ogres',
  'troll',
  'trolls',
  'skeleton',
  'skeletons',
  'ghost',
  'ghosts',
  'vampire',
  'vampires',
  'werewolf',
  'werewolves',
  'ghoul',
  'ghouls',
  'slime',
  'golem',
  'golems',
] as const;
const monsterSubjects = new Set<string>(MONSTER_SUBJECTS);
export function isMonsterSubject(subject: string): boolean {
  return monsterSubjects.has(subject.trim().toLowerCase());
}

export function contentOf(
  kind: string,
  subkind: string,
  roles: readonly string[],
  subjects: readonly string[],
  pack: string,
): Content | null {
  if (kind === 'ui' || kind === 'ui-kit' || kind === 'font') return 'ui';
  if (subkind === 'monster') return 'monsters';
  if (['character', 'creature', 'humanoid'].includes(subkind) && subjects.some(isMonsterSubject)) return 'monsters';
  if (['character', 'hero', 'npc'].includes(subkind)) return 'characters';
  if (kind === 'map') return 'environment';
  if (['item', 'prop', 'weapon', 'food', 'pickup'].includes(subkind)) return 'items';
  if (
    ['environment', 'terrain', 'building', 'nature', 'kit', 'background', 'tile', 'map'].includes(subkind) ||
    (kind === 'tile' && (subkind !== 'unknown' || !pack.startsWith('smallscaleint-')))
  )
    return 'environment';
  if (roles.includes('hero') || roles.includes('npc')) return 'characters';
  return null;
}
