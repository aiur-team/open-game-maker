// The samples the Resources and SettingsModels2158 boards draw (docs/design/ux-canvas/project/), as the API answers them,
// so a still of the app sits beside its board.
export const BOARD_NOW = '2026-12-16T22:00:00.000Z';

const reported = { basis: 'reported', stale: false, observedAt: null, window: 'week' };
const claude = { ...reported, id: 'claude:seven_day', label: 'Claude', resetsAt: '2026-12-17T17:00:00.000Z' };
const fal = {
  ...{ id: 'fal', label: 'fal', usedPercent: 60, resetsAt: '2027-01-01T08:00:00.000Z', window: 'month' },
  ...{ basis: 'estimate', stale: false, observedAt: null },
};
const view = { level: 'healthy', preference: 'balanced', windows: [], services: [] };

/** Resources: 62% of Minerals and 40% of Gas left. */
export const balances = { ...view, sources: [{ ...claude, usedPercent: 38 }, fal] };

/** SettingsModels2158: Claude has 74% left; Codex has 50%, from a reading ten minutes old that named no reset. */
export const models = {
  ...view,
  sources: [
    { ...claude, usedPercent: 26 },
    {
      ...{ ...reported, id: 'codex:codex', label: 'Codex', usedPercent: 50, resetsAt: null },
      observedAt: '2026-12-16T21:50:00.000Z',
    },
    fal,
  ],
};

export const agentDefaults = {
  value: { backend: 'codex', model: 'gpt-6.1-terra', effort: 'medium' },
  options: [
    {
      backend: 'claude',
      models: ['opus-5-5', 'fable', 'sonnet-5'],
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    { backend: 'codex', models: ['gpt-6.1-terra', 'gpt-6.1-mini'], efforts: ['low', 'medium', 'high', 'xhigh'] },
  ],
};

const plan = { model: null, planUsdPerMonth: 200 };
export const agentPriority = {
  source: 'aiur',
  routes: [
    { ...plan, backend: 'claude', account: 'second', leftPercent: 90 },
    { ...plan, backend: 'codex', account: 'gamebuilder', leftPercent: 50 },
    { ...plan, backend: 'claude', account: 'default', leftPercent: 74 },
    {
      ...{ backend: 'openrouter', account: null, model: 'anthropic/claude-sonnet-5' },
      ...{ leftPercent: null, planUsdPerMonth: null },
    },
  ],
};

// The API splits this week's recorded use; the board writes each share of the allowance, of which 38% is used.
const use = (minerals: number, gas: number) => ({
  mineralsPercent: minerals ? (minerals / 38) * 100 : null,
  gasPercent: gas || null,
});
const task = (title: string, detail: string, minerals: number, gas: number, still?: string) => ({
  ...{ id: title, title, detail, imageUrl: still ? `/_blob/${still}` : null },
  ...use(minerals, gas),
});
const cellar = {
  ...{ id: 'game', slug: 'game', title: 'Goblin Cellar', imageUrl: '/_blob/33655e496ef4fd332a1df4deee09c1b8' },
  ...use(17.7, 22),
  active: [
    task('Torch light flicker', 'Codex agent · working 14 min', 3.1, 0, '3c8d080041286ff7d17128cc9c129b49'),
    task('Cellar door sound', 'Claude agent · working 6 min', 1.2, 0.8),
    task('Rat swarm enemy sprite', 'Codex agent · working 41 min', 2.4, 6, '29faedcfac6f850f5735f96a871e27af'),
  ],
  previous: [
    task('Health potion pickup', 'Shipped Tue 8 Dec', 2, 3.2, '6e5813f0d8982bbea3fdedfada356d7c'),
    task('Stairs to level 2', 'Shipped Mon 7 Dec', 4.6, 0, '71b8ef19f3b10d8641bf411d8c86416d'),
    task('Orc sprite set', 'Shipped Mon 7 Dec', 1.1, 9.5, '552b7e4e03476e813e8312815e31da6c'),
    task('Victory screen', 'Shipped Sun 6 Dec', 3.3, 2.5, 'cb95ffeed0116e216a2c40c11f996a25'),
  ],
};
const blobs = {
  ...{ id: 'blobs', slug: 'blobs', title: 'Blobs VS Blocks', imageUrl: '/_blob/36f06e48366123d553b4a11e8f4a1e7d' },
  ...use(9.4, 8.5),
  active: [task('Aura clash HUD', 'Codex agent · working 22 min', 2.8, 0, '8926f75dd833cea757a514b24226e0a3')],
  previous: [task('Combo meter', 'Shipped Tue 8 Dec', 2.5, 2.5, '6d061bc0beba8dd2641a910ff0222053')],
};
const period = {
  ...{ startsAt: '2026-12-14T08:00:00.000Z', resetsAt: '2026-12-21T08:00:00.000Z' },
  ...{ minerals: 'estimate', gas: 'estimate' },
};

export const games = { period, games: [cellar, blobs] };
export const players = {
  period,
  players: [{ id: 'u1', name: 'Kim', ...use(27.5, 47), games: [cellar, blobs] }],
  assets: [],
};
