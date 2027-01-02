/** What the API answers Settings > Budget when nothing was spent and no limit is set. */
export const costs = {
  total: {
    spentUsd: 12,
    forecastUsd: 20,
    limitUsd: 700,
    estimatedUsd: 0,
    resetsAt: '2026-12-01T00:00:00.000Z',
    autoStop: false,
    stopped: null,
    history: [],
  },
  providers: [],
};

export const energy = {
  limits: { day: null, week: null, month: null },
  usage: { day: 0, week: 0, month: 0 },
  caps: [],
  resources: [],
  history: [],
};
