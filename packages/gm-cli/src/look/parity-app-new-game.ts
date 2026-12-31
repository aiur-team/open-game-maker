import type { AppFixture } from './parity-app-logo.js';
import { newGameAssets } from './parity-app-new-assets.js';
import { newGameFonts } from './parity-app-new-fonts.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const at = '2026-12-01T11:00:00.000Z';

/** The five looks of NgLook.dc.html with the boards' pictures. Each family's packs are its count badge. */
const look = (id: string, label: string, picture: string, packs: number) => ({
  id,
  label,
  views: ['iso'],
  creationChoice: true,
  thumbnail: { url: `/_blob/${picture}`, aiGenerated: false },
  packs: Array.from({ length: packs }, (_, index) => ({
    id: `${id}-${index}`,
    name: `${label} ${index + 1}`,
    thumbnailId: null,
    aiGenerated: false,
  })),
  sets: [],
});
const LOOKS = [
  look('isometric-2d', 'Isometric', 'ea050f349c381e13fd18f91eef34fe1c', 2),
  look('pixel-art', 'Pixel art', '809544ab3918ea74706c715480763b72', 1),
  look('chunky-low-poly', 'Chunky low poly', '7bf7f1b74ce8842e594ea7e98e34007a', 1),
  look('flat-cartoon', 'Flat cartoon', 'a131695640ad1f3d6bef0ab38ad78371', 1),
  look('sketch', 'Sketch', '951704ea5396212aaf4a733f08f22ece', 0),
];

/** The wizard picks up answers kept in this tab (`wizard-memory.ts`), so a step opens with the board's picks when they are there first. */
const step = (
  head: string,
  choices: Record<string, { picks: string[] }>,
  ready: (page: Page) => Promise<void>,
  mocks: Partial<AppFixture> = {},
): AppFixture => ({
  head,
  post: {},
  get: { '/api/catalog/style-families': LOOKS },
  ...mocks,
  session: { 'ogm.newGame.1': JSON.stringify({ userId: 'u1', values: { choices } }) },
  async arrive(page) {
    await ready(page);
    await page.mouse.move(0, 0);
  },
});
const picked =
  (...names: string[]) =>
  async (page: Page) => {
    for (const name of names) await page.getByRole('button', { name, exact: true, pressed: true }).waitFor(timeout);
  };

/** NewGameChat.dc.html: the builder has asked its question, and enough is known to make the plan. */
const said = [
  { actor: 'agent', text: 'Tell me about the game in your own words.' },
  {
    actor: 'creator',
    text: 'Two friends run a tiny bakery in a forest village and fight off goblins at night.',
    spoken: true,
  },
  {
    actor: 'agent',
    text: 'Is the fighting real-time or turn-based?',
    command: {
      decision_id: '',
      options: ['Real-time', 'Turn-based', 'You pick'].map((label, index) => ({ id: `${index}`, label })),
    },
  },
];
const talk: Partial<AppFixture> = {
  post: {
    '/api/v1/game-drafts': { draftId: 'd1', jobId: 'draft:d1' },
    // A probe only: the capture never starts a call.
    '/api/v1/voice/token': { token: 't', url: 'wss://voice.invalid', expires_at: '2099-01-01T00:00:00.000Z' },
  },
  get: {
    // The board's chip for the look says 16-bit.
    '/api/catalog/style-families': [look('pixel-art', '16-bit', '809544ab3918ea74706c715480763b72', 1)],
    '/api/v1/game-drafts/d1': {
      sessionId: 'd1',
      status: 'agreed',
      chatJobId: 'draft:d1',
      scope: { session_id: 'd1', revision: 1, title: 'Goblin bakery' },
    },
  },
  streams: {
    '/api/v1/jobs/draft%3Ad1/chat': said.map((message, index) => ({
      id: `m${index}`,
      job_id: 'draft:d1',
      kind: 'text',
      at,
      ...message,
    })),
  },
};

/** The steps of New Game that have a board, except Genre (compared with pictures) and Logo (its own file). */
export const NEW_GAME_FIXTURES: Record<string, AppFixture> = {
  ...newGameAssets(LOOKS),
  ...newGameFonts(LOOKS),
  'new-game-vibe': step('.new-game-head', { vibe: { picks: ['cozy', 'epic'] } }, picked('Cozy', 'Epic')),
  'new-game-look': step('.new-game-head', { family: { picks: ['isometric-2d'] } }, picked('Isometric')),
  'new-game-world': step('.new-game-head', { world: { picks: ['dungeon', 'forest'] } }, picked('Dungeon', 'Forest')),
  'new-game-players': step('.new-game-head', { players: { picks: ['single'] } }, picked('Solo')),
  'new-game-talk': step(
    '.new-game-head',
    {
      genre: { picks: ['adventure', 'rpg'] },
      vibe: { picks: ['cozy'] },
      family: { picks: ['pixel-art'] },
      world: { picks: ['forest'] },
      players: { picks: ['multi'] },
    },
    (page) => page.getByRole('button', { name: 'Make the plan' }).waitFor(timeout),
    talk,
  ),
};
