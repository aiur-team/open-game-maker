import type { AppFixture } from './parity-app-logo.js';
import { runningGame } from './parity-app-running-game.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };

/** The pictures the boards use, so a card shows the same art on both sides. */
const art = (hash: string) => `/_blob/${hash}`;
const created = (day: number) => `2026-11-${day}T12:00:00.000Z`;
const maker = { ownerId: 'u1', canPlay: true, canEdit: true, canManageAccess: true, canManageRelease: true };

/** The four games of Games.dc.html, GamesOpen.dc.html and GamesLandscape.dc.html, with the boards' words. */
export const GAMES = [
  {
    ...maker,
    id: 'g_blobs',
    slug: 'blobs',
    title: 'Blobs VS Blocks',
    tagline: 'Squish, stack and bounce your blobs past the blocks before they box you in.',
    choices: { genre: ['puzzle'] },
    tags: ['versus', 'online'],
    stats: { plays: 42, version: '14.2.0' },
    coverUrl: art('3ddceec1c0729fb1e0dbdbb0475c3be4'),
    logoInArt: true,
    createdAt: created(24),
    repo: null,
  },
  {
    ...maker,
    id: 'g_dusk',
    slug: 'dusk-helm',
    title: 'Dusk Helm',
    releaseState: 'coming_soon',
    coverUrl: art('726322b49cbb6779addc964e3cf5fdd9'),
    logoUrl: art('f0734931cb2adb4027504e46719e4f62'),
    createdAt: created(23),
    repo: null,
  },
  {
    ...maker,
    id: 'g_cellar',
    slug: 'goblin-cellar',
    title: 'Goblin Cellar',
    tagline: 'Build a dungeon and escape.',
    choices: { genre: ['RPG', 'battle'] },
    tags: ['solo', 'cozy', 'epic', 'Toy 3D', 'dungeon'],
    stats: { plays: 1400, version: '126.0.0' },
    coverUrl: art('cba57211a7252590dd9c2d98e1da74a3'),
    logoInArt: true,
    createdAt: created(22),
    repo: null,
  },
  {
    ...maker,
    id: 'g_restorebound',
    slug: 'restorebound',
    title: 'Restorebound',
    coverUrl: art('7e9256fefbbe7196b7ddd3b96ddc9f79'),
    logoUrl: art('6089b09e9246c71019c4611e18b42fff'),
    createdAt: created(21),
    repo: null,
  },
];

export const gamesList: Pick<AppFixture, 'head' | 'post' | 'get'> = {
  /* Not the Menu button: a phone on its side has none over an opened game. */
  head: '.games-screen',
  post: {},
  get: {
    '/api/v1/games': { games: GAMES },
    '/api/v1/jobs': { jobs: [] },
    ...Object.fromEntries(
      GAMES.flatMap(({ id }) => [
        [`/api/v1/games/${id}/branches`, { branches: [] }],
        [`/api/v1/games/${id}/commands`, { commands: [] }],
        [`/api/v1/games/${id}/workers`, { workers: [] }],
        [`/api/v1/games/${id}/previews`, { previews: [] }],
        [`/api/v1/games/${id}/review-rounds`, { rounds: [] }],
        [`/api/v1/games/${id}/tickets/completed`, { tickets: [] }],
      ]),
    ),
  },
};

const GAS = {
  id: 'fal',
  label: 'Gas',
  usedPercent: 0,
  resetsAt: null,
  basis: 'measured',
  stale: false,
  observedAt: created(24),
};

/** The boards have no pointer resting on a control and no focus ring. */
export async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/**
 * The boards draw the cards flat; with motion on, the app leans each card with the scroll. The background drifts to
 * random places, and the check ends every animation, so hold it at the first frame a player sees.
 */
async function restGames(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await rest(page);
  await page.evaluate(() => {
    for (const glow of document.querySelectorAll('.games-backdrop span'))
      for (const drift of glow.getAnimations()) drift.cancel();
  });
}

const gamePage = (title: string): AppFixture => ({
  ...gamesList,
  async arrive(page) {
    await page.getByRole('region', { name: `${title} spotlight` }).waitFor(timeout);
    await restGames(page);
  },
});

const settingsGet = {
  // SettingsHierarchy.dc.html shows an admin with no paired device.
  '/api/v1/me': { user: { id: 'u1' }, platformRole: 'admin', capability: 'creator' },
  '/api/v1/me/devices': { devices: [] },
  // Agents cannot sign in here (#4691), so the page has no row for them, like the board.
  '/api/v1/me/agents': {},
  '/api/v1/me/review-games': { games: [] },
  '/api/v1/energy/agent-defaults': { source: 'off', value: null, options: null },
  '/api/v1/energy': { level: 'limited', preference: 'balanced', windows: [], services: [], sources: [GAS] },
};

/** The screens people see most: signing in, all games, one game, the menu while playing and Settings. */
export const EVERYDAY_FIXTURES: Record<string, AppFixture> = {
  'sign-in': {
    head: '.si-card',
    post: {},
    get: {
      '/auth/get-session': null,
      // The email field offers saved passkeys; the capture has none.
      '/auth/passkey/generate-authenticate-options': { challenge: 'AAECAwQFBgcICQoLDA0ODw', rpId: '127.0.0.1' },
    },
    arrive: rest,
  },
  games: {
    ...gamesList,
    async arrive(page) {
      await page.getByRole('button', { name: /^Restorebound/u }).waitFor(timeout);
      await restGames(page);
    },
  },
  'game-page': gamePage('Blobs VS Blocks'),
  'game-page-landscape': gamePage('Goblin Cellar'),
  settings: {
    head: '.settings-screen',
    post: {},
    get: settingsGet,
    async arrive(page) {
      await page.getByText('None paired').waitFor(timeout);
      await rest(page);
    },
  },
  /* The board's own models. The page around the picker follows SettingsHierarchy.dc.html, which is newer, so the
     picker stands alone here, where its board has it. */
  'settings-models': {
    head: '.settings-screen',
    post: {},
    get: {
      ...settingsGet,
      '/api/v1/energy/agent-defaults': {
        source: 'saved',
        value: { backend: 'codex', model: 'gpt-6.1-terra', effort: 'medium' },
        options: [
          { backend: 'claude', models: ['Opus 5.5', 'Fable', 'Sonnet 5'], efforts: ['low', 'medium', 'high', 'max'] },
          { backend: 'codex', models: ['gpt-6.1-terra', 'gpt-6.1-mini'], efforts: ['low', 'medium', 'high', 'xhigh'] },
        ],
      },
    },
    async arrive(page) {
      const place = page.viewportSize()!.width < 700 ? '398.29px 14px auto' : '104px 40px auto 632px';
      await page.locator('.agent-defaults-source').waitFor(timeout);
      await page.addStyleTag({
        content: `.settings-group{visibility:hidden}[data-part=defaults]{position:fixed;inset:${place}}`,
      });
      await rest(page);
    },
  },
  account: {
    head: '.account-screen',
    post: {},
    get: {
      ...settingsGet,
      '/auth/passkey/list-user-passkeys': [{ id: 'p1', userId: 'u1', name: 'This phone' }],
      '/api/v1/me': { ...settingsGet['/api/v1/me'], name: 'Kim' },
      '/api/v1/github/connection': { connected: false },
    },
    async arrive(page) {
      await page.getByText('This phone').waitFor(timeout);
      await page.getByRole('button', { name: 'Game maker' }).click(timeout);
      await rest(page);
    },
  },
  devices: {
    head: '.settings-screen',
    post: {},
    get: settingsGet,
    async arrive(page) {
      await page.getByText('No paired devices').waitFor(timeout);
      await rest(page);
    },
  },
  'play-menu': {
    head: 'button[aria-label="Menu"]',
    // PauseMenu.dc.html and PauseLandscape.dc.html: the menu over the running game.
    frame: runningGame('1f72e615416034c1804c3659c388f6d7'),
    post: {
      '/api/v1/games/g_cellar/play': { played: true },
      '/api/v1/games/g_cellar/saves/lease': { token: 1, expiresAt: '2099-01-01T00:00:00.000Z' },
    },
    get: {
      ...gamesList.get,
      '/api/v1/games/g_cellar': GAMES[2],
      '/api/v1/games/g_cellar/branches/main/design': { rev: 1, buildId: 'b_1', doc: {} },
      '/api/v1/games/g_cellar/published': { buildId: 'b_1' },
      '/api/v1/games/g_cellar/saves': { slots: [] },
      '/api/v1/games/g_cellar/scene-access': { allowed: true },
    },
    async arrive(page) {
      await page.locator('button[aria-label="Menu"]').click(timeout);
      await page.getByRole('dialog', { name: 'Paused' }).waitFor(timeout);
      await rest(page);
    },
  },
};
