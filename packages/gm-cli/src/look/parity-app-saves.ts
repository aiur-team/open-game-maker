import type { AppFixture } from './parity-app-logo.js';
import { cellar, pause, press, settle } from './parity-app-play.js';
import { rest } from './parity-app-everyday.js';
import { runningGame } from './parity-app-running-game.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const at = '/api/v1/games/g_cellar/saves';
/** The picture of the game under the boards' sheets. */
const VALLEY = '1f72e615416034c1804c3659c388f6d7';
/** A Thursday, on which the boards' times read "Today", "Yesterday" and "Mon". */
const NOW = Date.parse('2026-11-12T14:40:00Z');

/** The app takes a save's picture only as a small WebP of its own, so each stands in for the board's picture beside it. */
const BLANK = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=';
const PICTURES = {
  meadow: '872297a93885b712cae462724579bd64',
  camp: '6542c56dab71e4c9e3fd37eae85f52d4',
  forest: '61ce756c37a2d33cfa09b46f8efab54c',
  crypt: '846b7bcff6d10e45d6296458c240c867',
  cellar: 'e53607da92b7d30a4a5d9f5b91e12059',
};
type Picture = keyof typeof PICTURES;
const showPictures = (page: Page, pictures: Picture[]) =>
  page.locator('.ogm-save-shot').evaluateAll(
    (shots, sources) =>
      Promise.all(
        shots.map((shot, index) => {
          (shot as HTMLImageElement).src = sources[index]!;
          return (shot as HTMLImageElement).decode();
        }),
      ),
    pictures.map((name) => `/_blob/${PICTURES[name]}`),
  );

const save = (savedAt: string, releaseVersion: string, status = 'ok') => ({
  buildId: 'b_1',
  releaseVersion,
  savedAt: `2026-11-${savedAt}:00Z`,
  status,
  thumbnail: BLANK,
});
const slot = (slotId: string, headRevision: number, saved: object, earlierRevisions: object[] = []) => ({
  userId: 'u1',
  gameId: 'g_cellar',
  slotId,
  kind: slotId === 'auto' ? 'auto' : 'manual',
  headRevision,
  ...saved,
  earlierRevisions,
});
const SLOTS = [
  slot('auto', 9, save('12T14:32', '14.0.0')),
  slot('1', 6, save('12T09:10', '14.0.0'), [
    { revision: 5, ...save('11T21:44', '14.0.0') },
    { revision: 4, ...save('11T18:02', '14.0.0') },
    { revision: 3, ...save('09T20:15', '13.0.0') },
  ]),
  slot('2', 2, save('09T21:05', '13.0.0', 'needs_migration')),
  slot('3', 1, save('02T12:00', '9.0.0', 'unsupported_old')),
];

const SAVED = { saveSchemaVersion: 1, data: {} };

/** What a game brought in from elsewhere says of its saves; only such a game keeps a save that lost to the cloud. */
const IMPORTED = { upstream: '1', engine: '1', game: '1', mods: [], shim: '1', format: '1', namespace: 'cellar' };
const game = (own: object) => runningGame(VALLEY, undefined, { saves: true, saveSchema: 1, ...own });
async function openSaves(page: Page) {
  await page.clock.setFixedTime(NOW);
  await pause(page);
  await press(page, 'More');
  await press(page, 'Saves');
  await settle(page);
}

/** A game's saves, over the game. */
export const SAVES_FIXTURES: Record<string, AppFixture> = {
  saves: {
    ...cellar(game({ manualSaveSlots: true }), {
      [at]: { slots: SLOTS },
      [`${at}/auto`]: SAVED,
    }),
    async arrive(page) {
      await openSaves(page);
      await showPictures(page, ['meadow', 'camp', 'crypt', 'cellar']);
      await rest(page);
    },
  },
  'saves-slot': {
    ...cellar(game({ manualSaveSlots: true }), {
      [at]: { slots: SLOTS },
      [`${at}/auto`]: SAVED,
    }),
    async arrive(page) {
      await openSaves(page);
      await page.getByRole('button', { name: 'Open Slot 1' }).click(timeout);
      await settle(page);
      await showPictures(page, ['camp', 'meadow', 'forest', 'crypt']);
      await rest(page);
    },
  },
  'saves-conflict': {
    ...cellar(game({ importedSave: IMPORTED }), {
      [at]: { slots: [slot('auto', 6, save('12T09:10', '14.0.0'))] },
      [`${at}/auto`]: SAVED,
    }),
    async arrive(page) {
      await openSaves(page);
      await keepCopy(page);
      /* The sheet reads the device's copies as it opens. */
      await page.locator('.ogm-save-sheet').getByRole('button', { name: 'Back' }).click(timeout);
      await press(page, 'Saves');
      await settle(page);
      await showPictures(page, ['meadow', 'camp']);
      await rest(page);
    },
  },
};

/** A save that this device kept when the cloud had a newer one. The app has made the store by then. */
async function keepCopy(page: Page) {
  await page.evaluate(
    async ({ createdAt, thumbnail }) => {
      const save = JSON.stringify({ saveSchemaVersion: 1, data: {}, thumbnail });
      const stream = new Response(save).body!.pipeThrough(new CompressionStream('gzip'));
      const body = new Uint8Array(await new Response(stream).arrayBuffer());
      const scope = { userId: 'u1', gameId: 'g_cellar', branchId: 'main' };
      const headers = { 'x-save-user': 'u1', 'x-save-branch': 'main', 'x-save-schema': '14', 'if-match': '5' };
      await new Promise<void>((resolve, reject) => {
        const opened = indexedDB.open('ogm-saves-v2');
        opened.onerror = () => reject(opened.error);
        opened.onsuccess = () => {
          const change = opened.result.transaction('copies', 'readwrite');
          change
            .objectStore('copies')
            .put({ ...scope, key: 'copy', slotId: 'auto', label: 'copy', headers, body, createdAt });
          change.oncomplete = () => {
            opened.result.close();
            resolve();
          };
          change.onerror = () => reject(change.error);
        };
      });
    },
    { createdAt: Date.parse('2026-11-12T14:32:00Z'), thumbnail: BLANK },
  );
}
