// Minerals and Gas replies for the studio menu's games-list specs.
export const energyView = {
  level: 'limited',
  preference: 'balanced',
  windows: [
    { window: 'day', usedPercent: 40, resetsAt: '2026-11-09T08:00:00.000Z' },
    { window: 'week', usedPercent: 80, resetsAt: '2026-11-09T08:00:00.000Z' },
    { window: 'month', usedPercent: null, resetsAt: '2026-12-01T08:00:00.000Z' },
  ],
  services: [
    { service: 'voice', usedPercent: null },
    { service: 'images', usedPercent: null },
  ],
  sources: [
    {
      id: 'claude:week',
      label: 'Claude',
      usedPercent: 80,
      resetsAt: null,
      basis: 'reported',
      observedAt: null,
      stale: false,
    },
  ],
};

// From game select the menu opens Resources for all games (#3050).
export const gamesResources = {
  period: {
    startsAt: '2026-11-02T08:00:00.000Z',
    resetsAt: '2026-11-09T08:00:00.000Z',
    minerals: 'estimate',
    gas: 'estimate',
  },
  games: [
    {
      id: 'g_blobs',
      slug: 'blobs-vs-blocks',
      title: 'Blobs VS Blocks',
      imageUrl: null,
      mineralsPercent: 30,
      gasPercent: null,
      active: [],
      previous: [],
    },
  ],
};
