import { EVERYDAY_FIXTURES } from './parity-app-everyday.js';
import { runningGame } from './parity-app-running-game.js';
import { EDITOR_FIXTURES, used } from './parity-app-editor.js';
import type { AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };

export const base = EVERYDAY_FIXTURES['game-page']!;
const { games: owned } = base.get!['/api/v1/games'] as { games: Record<string, unknown>[] };

/** GamesOpenPlayer.dc.html: the same four games, for somebody who only plays them. */
export const played = owned.map((game) => ({
  ...game,
  ownerId: 'u9',
  canEdit: false,
  canManageAccess: false,
  canManageRelease: false,
}));

const person = (userId: string, name: string, role: string, access: string) => ({
  email: `${userId}@example.com`,
  name,
  userId,
  role,
  access,
});
/** Access.dc.html: the owner and the four people on the board. */
const people = [
  person('u1', 'Kit', 'maker', 'edit'),
  person('u2', 'Ari', 'maker', 'edit'),
  person('u3', 'Kim', 'maker', 'play'),
  person('u4', '[Player]', 'player', 'play'),
  person('u5', '[Tester]', 'player', 'hide'),
];

/** The sheets stand over one game that nobody has published yet: a cover, twelve plays, no words and no tags. */
const [blobs] = owned;
const unpublished = {
  ...blobs,
  tagline: undefined,
  choices: undefined,
  tags: [],
  stats: { plays: 12 },
  coverUrl: '/_blob/a131695640ad1f3d6bef0ab38ad78371',
};

export async function openCog(page: Page) {
  await base.arrive(page);
  await page.getByRole('button', { name: 'Blobs VS Blocks settings' }).click(timeout);
}

/** The board has no pointer on the cog and no key on a tile. */
async function leaveCog(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** A sheet's board stands over a picture; of the app's page behind it, only what the board draws there is `shown`. */
const overPicture = (page: Page, picture: string, shown?: string) =>
  page.addStyleTag({
    content: `body{background:url('/_blob/${picture}') center/cover}
      ${shown ? `#root{background:none}#root *{visibility:hidden}#root :is(${shown}){visibility:visible}` : '#root{opacity:0}'}`,
  });

async function openDownload(page: Page) {
  await openCog(page);
  /* With a key, so the focused device has its ring as on the boards. */
  await page.locator('[data-menu-tool="download"]').press('Enter', timeout);
  await page.getByRole('dialog', { name: 'Play on a handheld' }).waitFor(timeout);
  await overPicture(page, 'a131695640ad1f3d6bef0ab38ad78371');
}

const maker: AppFixture = {
  ...base,
  get: {
    ...base.get,
    '/api/v1/games': { games: [unpublished] },
    '/api/v1/games/g_blobs/access': { users: people, invited: [] },
    '/api/v1/games/g_blobs/external-source': { imported: false },
  },
};

/** One opened game and what lies behind its cog: settings, access and the handheld download. */
const CELLAR = '1f72e615416034c1804c3659c388f6d7';
const limited = EDITOR_FIXTURES['editor-scenes']!;
const STILL = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAdQo/JUpv+BiOh/AAA=';
/** The board's game: it reports two errors, and it has stills of the last ten seconds. */
const faultyGame = runningGame(CELLAR).replace(
  "if (t === 'design.apply')",
  `if (t === 'capture.still') send('capture.frame', { image: payload.offsetMs > 10_000 ? undefined : '${STILL}' }, id);
      if (t === 'design.apply') for (const message of ['one', 'two']) send('fault', { kind: 'error', message });
      if (t === 'design.apply')`,
);
/** A microphone and a dictation service of our own: somebody says the board's sentence and is still listening. */
async function giveDictation(page: Page, said: string) {
  await page.evaluate((text) => {
    navigator.mediaDevices.getUserMedia = () => {
      const context = new AudioContext();
      const to = context.createMediaStreamDestination();
      const steady = context.createConstantSource();
      steady.connect(to);
      steady.start();
      return Promise.resolve(to.stream);
    };
    window.WebSocket = class extends EventTarget {
      static readonly OPEN = 1;
      readyState = 1;
      constructor() {
        super();
        setTimeout(() => {
          this.dispatchEvent(new Event('open'));
          const data = JSON.stringify({ v: 1, type: 'transcript', kind: 'partial', text });
          this.dispatchEvent(new MessageEvent('message', { data }));
        });
      }
      send() {}
      close() {}
    } as unknown as typeof WebSocket;
  }, said);
}
/** A press of the pad's A button, as the app's gamepad reader sends it. */
const pressA = (page: Page) =>
  page.evaluate(() => {
    const press = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true });
    document.documentElement.dataset.focusInput = 'gamepad';
    document.activeElement!.dispatchEvent(Object.assign(press, { ogmGamepad: true }));
  });
const signIn = EVERYDAY_FIXTURES['sign-in']!;
const playMenu = EVERYDAY_FIXTURES['play-menu']!;
const cellar = '/api/v1/games/g_cellar';

export const GAME_PAGE_FIXTURES: Record<string, AppFixture> = {
  'game-page-player': {
    ...base,
    get: {
      ...base.get,
      '/api/v1/me': { user: { id: 'u1' }, platformRole: 'none', capability: 'player' },
      '/api/v1/games': { games: played },
    },
  },
  /* The opened game of GamesOpen.dc.html with its cog open. */
  'game-settings': {
    ...maker,
    get: { ...maker.get, '/api/v1/games': base.get!['/api/v1/games'] },
    async arrive(page) {
      await openCog(page);
      await page.getByText('5 people').waitFor(timeout);
      await leaveCog(page);
    },
  },
  /* The same page for a player, whose cog holds Forks and Download. */
  'game-settings-player': {
    ...base,
    get: {
      ...base.get,
      '/api/v1/me': { user: { id: 'u1' }, platformRole: 'none', capability: 'player' },
      '/api/v1/games': { games: played },
    },
    async arrive(page) {
      await openCog(page);
      await page.locator('[data-menu-tool="download"]').waitFor(timeout);
      await leaveCog(page);
    },
  },
  'game-access': {
    ...maker,
    async arrive(page) {
      await openCog(page);
      await page.locator('[data-menu-tool="access"]').click(timeout);
      await page.getByText('[Tester]').waitFor(timeout);
      /* The board has no pointer and no key on Back. */
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    },
  },
  /* Export.dc.html: Steam Deck has the focus, as the sheet gives it. */
  'game-download': { ...maker, arrive: openDownload },
  'game-download-done': {
    ...maker,
    async arrive(page) {
      await openDownload(page);
      /* The installer needs an app on HTTPS, which the check's is not; the board's file is 6 KB. */
      await page.evaluate(() => {
        const { test } = RegExp.prototype;
        RegExp.prototype.test = function (text) {
          return test.call(this, text === location.origin ? text.replace('http:', 'https:') : text);
        };
        const { fetch } = window;
        window.fetch = (input, init) =>
          String(input).startsWith('/deck/')
            ? Promise.resolve(new Response(`[Desktop Entry]\n__OGM_ORIGIN__\n${'#'.repeat(6100)}`))
            : fetch(input, init);
        HTMLAnchorElement.prototype.click = () => {};
      });
      await page.getByRole('button', { name: 'Steam Deck' }).click(timeout);
      await page.getByText('Back to Gaming Mode').waitFor(timeout);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    },
  },
  /* LimitReached.dc.html: the request that was turned away in the editor's chat, over the board's picture. */
  'limit-reached': {
    ...limited,
    /* Read when the check runs: the published CLI loads this file without the boards its scenes are built from. */
    get get() {
      return {
        ...limited.get,
        /* The board's figures: no Minerals and 40% Gas, and nothing waits behind Menu. The app shows the two as one. */
        '/api/v1/energy': {
          ...(limited.get!['/api/v1/energy'] as object),
          sources: [used('claude:max', 100), used('fal', 60)],
        },
        '/api/v1/me/tasks': { tasks: [], incomplete: false },
      };
    },
    async arrive(page) {
      await page.locator('.ogm-board.ev').waitFor(timeout);
      await page.evaluate(() =>
        localStorage.setItem(
          'ogm.limit-request.edit-g_cellar-main',
          JSON.stringify({ text: 'Make the torches warmer', resetsAt: new Date(2026, 11, 3, 9).toISOString() }),
        ),
      );
      await page.reload();
      await page.getByRole('dialog', { name: 'Out of Minerals' }).waitFor(timeout);
      await overPicture(page, CELLAR, '.res,.res *,.studio-menu-button,.studio-menu-button *');
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    },
  },
  /* BugReport.dc.html: the sheet over the paused game while the player says what went wrong. */
  'bug-report': {
    ...playMenu,
    frame: faultyGame,
    post: {
      ...playMenu.post,
      '/api/v1/voice/dictation-token': {
        token: 't',
        url: 'wss://voice.invalid',
        expires_at: '2099-01-01T00:00:00.000Z',
      },
    },
    get: {
      ...playMenu.get,
      [`${cellar}/published`]: { gameId: 'g_cellar', buildId: 'b_1', id: 'r_14', version: '14' },
      [cellar]: { ...(playMenu.get![cellar] as object), title: 'Dusk Helm', repoVisibility: 'private' },
    },
    async arrive(page) {
      await giveDictation(page, 'The goblin walked through the wall by the camp');
      await playMenu.arrive(page);
      await page.getByRole('button', { name: 'Report a bug' }).click(timeout);
      await page.getByRole('button', { name: 'Screenshot 10 seconds ago' }).click(timeout);
      /* The check takes no picture that is written into the page, so the stills show the board's by its address. */
      await page.locator('.play-bug-stills img').evaluateAll((stills, src) => {
        for (const still of stills) (still as HTMLImageElement).src = src;
      }, `/_blob/${CELLAR}`);
      await page.getByRole('button', { name: 'Dictate' }).click(timeout);
      await page.getByText('The goblin walked').waitFor(timeout);
      await page.locator('.play-bug-wave > i[style="height: 32px;"]').waitFor(timeout);
      await page.mouse.move(0, 0);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    },
  },
  /* Handheld2933.dc.html: the library with the controller on the first game. */
  'handheld-library': {
    ...EVERYDAY_FIXTURES['games']!,
    async arrive(page) {
      await EVERYDAY_FIXTURES['games']!.arrive(page);
      await page.evaluate(() => {
        document.documentElement.dataset.focusInput = 'gamepad';
        document.querySelector<HTMLElement>("[data-game-id='g_blobs'] .game-tile")!.focus();
      });
    },
  },
  /* Handheld2933.dc.html: the keyboard that a controller opens in a text field. */
  'handheld-keyboard': {
    ...signIn,
    async arrive(page) {
      await page.getByRole('textbox', { name: 'Email' }).fill('kim@example.com');
      await pressA(page);
      await page.getByRole('dialog', { name: 'Keyboard' }).waitFor(timeout);
    },
  },
};
