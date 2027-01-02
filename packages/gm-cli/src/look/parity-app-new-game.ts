import { BoardPicture, type AppFixture } from './parity-app-logo.js';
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
    thumbnailUrl: null,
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
  made: Record<string, unknown> = {},
): AppFixture => ({
  head,
  post: {},
  get: { '/api/catalog/style-families': LOOKS },
  ...mocks,
  session: { 'ogm.newGame.1': JSON.stringify({ userId: 'u1', at: Date.now(), values: { choices, ...made } }) },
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

/**
 * NewGameChat.dc.html with its landscape and desktop boards: enough is known to make the plan, so the finished card shows
 * what the steps before it made.
 */
const said = [
  { actor: 'agent', text: 'Tell me about the game in your own words.' },
  {
    actor: 'creator',
    text: 'A lone hero goes down into a dark cellar. The boss waits at the bottom.',
    spoken: true,
  },
  {
    actor: 'agent',
    text: 'How many goblins at once?',
    command: {
      decision_id: '',
      options: ['A few', 'A horde', 'You pick'].map((label, index) => ({ id: `${index}`, label })),
    },
  },
];
const image = (id: string, picture: string, aiGenerated = true) => ({
  id,
  status: 'ready',
  options: [{ index: 0, url: `/_blob/${picture}`, meta: { aiGenerated, source: 'parity fixture' } }],
});
const LILITA = '/api/catalog/media/LilitaOne';
const talk = (messages: typeof said): Partial<AppFixture> => ({
  post: {
    '/api/v1/game-drafts': { draftId: 'd1', jobId: 'draft:d1' },
    '/api/v1/new-game/logos': (body: unknown) =>
      (body as { kind?: string } | null)?.kind === 'background'
        ? image('background', '33655e496ef4fd332a1df4deee09c1b8')
        : // The board's card has no offer of a new logo: the maker's own picture never gets one.
          image('logo', '954b7a9a34c799cbc545d0485c349390', false),
    // A probe only: the capture never starts a call.
    '/api/v1/voice/token': { token: 't', url: 'wss://voice.invalid', expires_at: '2099-01-01T00:00:00.000Z' },
  },
  get: {
    // The board's tag for the look names its pack.
    '/api/catalog/style-families': [look('chunky-low-poly', 'KayKit', '7bf7f1b74ce8842e594ea7e98e34007a', 1)],
    '/api/catalog/assets': {
      assets: [
        {
          id: 'lilita',
          title: 'Lilita One',
          kind: 'font',
          license: 'OFL-1.1',
          aiGenerated: false,
          pack: { id: 'google-fonts', title: 'Google Fonts' },
          rights: { uses: ['in-game'], attribution: null },
          font: { family: 'Lilita One', categories: ['display'], weight: 400, italic: false },
          previews: { source: LILITA },
        },
      ],
      nextCursor: null,
    },
    [LILITA]: new BoardPicture('/apps/web/design-parity/fonts/LilitaOne.ttf'),
    '/api/v1/game-drafts/d1': {
      sessionId: 'd1',
      status: 'agreed',
      chatJobId: 'draft:d1',
      scope: {
        session_id: 'd1',
        revision: 1,
        title: 'Goblin Cellar',
        tagline: 'Fight your way down a cellar full of goblins.',
      },
    },
  },
  streams: {
    '/api/v1/jobs/draft%3Ad1/chat': messages.map((message, index) => ({
      id: `m${index}`,
      job_id: 'draft:d1',
      kind: 'text',
      at,
      ...message,
    })),
  },
});
/** What the Fonts and Logo steps keep in the tab. A thread belongs to its title, look and vibe. */
const thread = (name: string) => ({
  key: JSON.stringify(['Spooky Action', 'chunky-low-poly', 'Spooky']),
  requests: [{ id: 1, requestKey: name, text: name, messages: [name] }],
});
const made = {
  fonts: { gameText: { assetId: 'lilita', family: 'Lilita One', bold: false, italic: false } },
  logo: thread('logo'),
  background: thread('background'),
  chosenBackground: 'background',
};

const finished = (messages: typeof said): AppFixture =>
  step(
    '.new-game-head',
    {
      genre: { picks: ['Action', 'rpg'] },
      vibe: { picks: ['Spooky'] },
      family: { picks: ['chunky-low-poly'] },
      players: { picks: ['multi'] },
    },
    async (page) => {
      await page.getByRole('button', { name: 'Make the plan' }).waitFor(timeout);
      await page.waitForFunction(
        () =>
          document.querySelectorAll('.finished-card img').length === 2 &&
          getComputedStyle(document.querySelector('.finished-card h2')!).fontFamily.includes('ogm-preview'),
      );
    },
    talk(messages),
    made,
  );

/** The steps of New Game that have a board, except Genre (compared with pictures) and Logo (its own file). */
export const NEW_GAME_FIXTURES: Record<string, AppFixture> = {
  ...newGameAssets(LOOKS),
  ...newGameFonts(LOOKS),
  'new-game-vibe': step('.new-game-head', { vibe: { picks: ['cozy', 'epic'] } }, picked('Cozy', 'Epic')),
  'new-game-look': step('.new-game-head', { family: { picks: ['isometric-2d'] } }, picked('Isometric')),
  'new-game-world': step('.new-game-head', { world: { picks: ['dungeon', 'forest'] } }, picked('Dungeon', 'Forest')),
  'new-game-players': step('.new-game-head', { players: { picks: ['single'] } }, picked('Solo')),
  // The board's phone and landscape threads begin after the agent's first message.
  'new-game-talk': finished(said.slice(1)),
  'new-game-talk-desktop': finished(said),
};
