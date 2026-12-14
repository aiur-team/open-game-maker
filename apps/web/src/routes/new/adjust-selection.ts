export type AdjustLevel = 'set' | 'pack' | 'asset';
export type AdjustChoice = 'want' | 'avoid';
export type AdjustSelection = Record<AdjustLevel, Record<string, AdjustChoice>>;

const emptyLevel = (): Record<string, AdjustChoice> => Object.create(null) as Record<string, AdjustChoice>;

export function emptyAdjustSelection(): AdjustSelection {
  return { set: emptyLevel(), pack: emptyLevel(), asset: emptyLevel() };
}

/** Clicking a selected choice clears it; choosing the opposite replaces it. */
export function toggleAdjustChoice(
  selection: AdjustSelection,
  level: AdjustLevel,
  id: string,
  choice: AdjustChoice,
): AdjustSelection {
  const next = Object.assign(emptyLevel(), selection[level]);
  if (next[id] === choice) delete next[id];
  else next[id] = choice;
  return { ...selection, [level]: next };
}

export function countAdjustChoices(selection: AdjustSelection): Record<AdjustChoice, number> {
  const counts = { want: 0, avoid: 0 };
  for (const level of ['set', 'pack', 'asset'] as const) {
    for (const choice of Object.values(selection[level])) counts[choice]++;
  }
  return counts;
}

/** Keep exclusions and known authored individual choices when generated assets are disabled. */
export function authoredAssetChoices(
  choices: Readonly<Record<string, AdjustChoice>>,
  provenance: ReadonlyMap<string, boolean>,
): Record<string, AdjustChoice> {
  return Object.fromEntries(
    Object.entries(choices).filter(([id, choice]) => choice === 'avoid' || provenance.get(id) === false),
  );
}
