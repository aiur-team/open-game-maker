import { AUDIO_STYLES, ScopeChoices, audioStyle, hasAudioDirection, type AudioDirection } from '@ogm/contracts/browser';

export const STEP_ORDER = [
  'genre',
  'vibe',
  'family',
  'world',
  'players',
  'adjust',
  'sound',
  'fonts',
  'logo',
  'talk',
] as const;
export type StepKey = (typeof STEP_ORDER)[number];
export type ChoiceKey = Exclude<StepKey, 'adjust' | 'fonts' | 'logo' | 'talk'>;
export type Option = { id: string; label: string; disabled?: boolean; image?: string | null };
export type StepDefinition = {
  key: ChoiceKey;
  title: string;
  ask: string;
  hint?: string;
  max: number;
  options: Option[];
};
export type StepChoice = { picks: string[]; other?: string };
export type NewGameChoices = Partial<Record<ChoiceKey, StepChoice>>;

const option = (id: string, label: string): Option => ({ id, label });

/** The World step's options (#1351 approved mock), each with the pack `settings` it covers (tagged and pack-card vocabularies). */
export const WORLD_OPTIONS: (Option & { settings: string[] })[] = [
  {
    ...option('fantasy', 'Fantasy'),
    settings: [
      'fantasy',
      'medieval',
      'medieval-village',
      'tavern',
      'castle',
      'crypt',
      'cave',
      'dungeon',
      'ruins',
      'forest',
      'desert',
    ],
  },
  { ...option('sci-fi', 'Sci-fi'), settings: ['sci-fi'] },
  { ...option('modern', 'Modern'), settings: ['modern', 'modern-city'] },
  { ...option('western', 'Western'), settings: ['western'] },
  { ...option('pirate', 'Pirate'), settings: ['pirate'] },
  { ...option('horror', 'Horror'), settings: ['horror', 'crypt'] },
];

export const STATIC_STEPS = {
  genre: {
    key: 'genre',
    title: 'Genre',
    ask: 'What kind of game is it?',
    hint: 'Pick up to 3',
    max: 3,
    options: [
      option('shooter', 'Shooter'),
      option('adventure', 'Adventure'),
      option('rpg', 'RPG'),
      option('sports', 'Sports'),
      option('racing', 'Racing'),
      option('strategy', 'Strategy'),
      option('puzzle', 'Puzzle'),
      option('battle', 'Battle'),
      option('platformer', 'Platformer'),
      option('sim', 'Sim'),
      option('roguelike', 'Roguelike'),
      option('craft', 'Craft'),
      option('tcg', 'TCG'),
      option('rhythm', 'Rhythm'),
      option('tabletop', 'Tabletop'),
    ],
  },
  vibe: {
    key: 'vibe',
    title: 'Vibe',
    ask: 'How should it feel?',
    hint: 'Pick up to 3',
    max: 3,
    options: [
      option('retro', 'Retro'),
      option('future', 'Future'),
      option('cool', 'Cool'),
      option('cute', 'Cute'),
      option('old', 'Old'),
      option('creepy', 'Creepy'),
      option('cozy', 'Cozy'),
      option('epic', 'Epic'),
      option('surreal', 'Surreal'),
      option('funny', 'Funny'),
      option('calm', 'Calm'),
    ],
  },
  world: {
    key: 'world',
    title: 'World',
    ask: 'Where does it take place?',
    hint: 'Pick up to 3',
    max: 3,
    options: [
      option('dungeon', 'Dungeon'),
      option('forest', 'Forest'),
      option('space', 'Space'),
      option('city', 'City'),
      option('ocean', 'Ocean'),
      option('desert', 'Desert'),
      option('sky', 'Sky islands'),
      option('snow', 'Snow'),
      option('castle', 'Castle'),
      option('farm', 'Farm'),
      option('haunted', 'Haunted'),
    ],
  },
  players: {
    key: 'players',
    title: 'Players',
    ask: 'Who plays?',
    hint: 'Pick one',
    max: 1,
    options: [option('single', 'Solo'), option('multi', 'Multiplayer')],
  },
} satisfies Record<'genre' | 'vibe' | 'world' | 'players', StepDefinition>;

function labelsFor(key: 'genre' | 'vibe' | 'world', picks: string[]): string[] {
  const options = key === 'world' ? [...STATIC_STEPS.world.options, ...WORLD_OPTIONS] : STATIC_STEPS[key].options;
  const labels = new Map(options.map(({ id, label }) => [id, label]));
  return picks.map((pick) => labels.get(pick) ?? pick);
}

function customScopeAnswers(choices: NewGameChoices, except?: ChoiceKey): string {
  return (Object.entries(choices) as [ChoiceKey, StepChoice | undefined][])
    .flatMap(([key, value]) =>
      key !== 'genre' && key !== 'sound' && key !== except && value?.other ? [`${key}: ${value.other}`] : [],
    )
    .join('\n');
}

export function customScopeAnswerLimit(choices: NewGameChoices, key: ChoiceKey): number | undefined {
  if (key === 'genre') {
    // Reserve space for the two other preset choices even if the creator picks them after typing.
    const longestLabel = Math.max(...STATIC_STEPS.genre.options.map(({ label }) => label.length));
    return (ScopeChoices.shape.genre.maxLength ?? 200) - (STATIC_STEPS.genre.max - 1) * (longestLabel + 2);
  }
  const maxLength = ScopeChoices.shape.other.unwrap().maxLength;
  if (maxLength === null) return undefined;
  const otherAnswers = customScopeAnswers(choices, key);
  const prefix = `${otherAnswers ? '\n' : ''}${key}: `;
  return Math.max(0, maxLength - otherAnswers.length - prefix.length);
}

export function scopeChoicesFrom(
  choices: NewGameChoices,
  camera?: string,
  fonts?: ScopeChoices['fonts'],
  title?: string,
): ScopeChoices {
  const other = customScopeAnswers(choices);
  const audio = audioDirectionFrom(choices);
  return {
    genre:
      [...labelsFor('genre', choices.genre?.picks ?? []), choices.genre?.other?.trim()].filter(Boolean).join(', ') ||
      'Open-ended',
    vibe: labelsFor('vibe', choices.vibe?.picks ?? []).join(', ') || 'Open-ended',
    family: choices.family?.picks[0] ?? 'any',
    world: labelsFor('world', choices.world?.picks ?? []).join(', ') || 'Open-ended',
    players: choices.players?.picks.includes('multi') ? 'multi' : 'single',
    pov: camera ?? 'undetermined',
    ...(title ? { title } : {}),
    ...(audio ? { audio } : {}),
    ...(fonts ? { fonts } : {}),
    ...(other ? { other } : {}),
  };
}

/**
 * The audio direction the Sound step picked, as the contract's direction axes: a style tile's genre and mood, plus any
 * free text. A step with no pick (or a skip) yields no direction, so the game falls back to the tagging defaults.
 */
export function audioDirectionFrom(choices: NewGameChoices): AudioDirection | undefined {
  const choice = choices.sound;
  if (!choice) return undefined;
  const style = audioStyle(choice.picks[0]);
  const direction: AudioDirection = {
    ...(style ? { style: style.style, mood: style.mood } : {}),
    ...(choice.other ? { other: choice.other } : {}),
  };
  return hasAudioDirection(direction) ? direction : undefined;
}

export function choiceLabels(key: ChoiceKey, choice: StepChoice | undefined): string[] {
  if (!choice) return [];
  if (key === 'genre' || key === 'vibe' || key === 'world') return labelsFor(key, choice.picks);
  if (key === 'players') {
    return choice.picks.map((pick) => STATIC_STEPS.players.options.find(({ id }) => id === pick)?.label ?? pick);
  }
  if (key === 'sound') {
    const labels = new Map<string, string>(AUDIO_STYLES.map(({ id, label }) => [id, label]));
    return choice.picks.map((pick) => labels.get(pick) ?? pick);
  }
  return choice.picks;
}

export function suggestedGameTitle(choices: NewGameChoices): string {
  return (
    [choiceLabels('vibe', choices.vibe)[0], choiceLabels('genre', choices.genre)[0]].filter(Boolean).join(' ') ||
    'New game'
  );
}
