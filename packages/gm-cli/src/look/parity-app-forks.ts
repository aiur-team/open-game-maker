import { base, openCog, played } from './parity-app-game-pages.js';
import { Answer, type AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };

const NOTES = [
  'Boss rush',
  'Night arena',
  'Combo meter',
  'Chain counter sound',
  'Two-player mode',
  'New blob faces',
  'Online rooms',
];
/** ForksTree.dc.html: versions 10 to 4 of the game, and the three copies made from it. */
const history = NOTES.map((summary, index) => ({
  id: `r${10 - index}`,
  version: `${10 - index}`,
  live: !index,
  summary,
}));
const feature = (text: string, description: string) => ({ text, version: '2', description });
const NIGHT = [
  feature('After-dark arena', 'A darker arena with glowing hazards and softer lighting.'),
  feature('Night soundtrack', 'A new soundtrack plays during night matches.'),
  feature('Lantern pickups', 'Players can collect lanterns to light nearby blocks.'),
];
const fork = (
  title: string,
  creatorName: string,
  from: string,
  versionsAhead: number,
  status: string,
  into?: string,
) => ({
  ...{ id: `g_${title.split(' ')[0]!.toLowerCase()}`, title, creatorName, versionsAhead, status },
  ...{ published: true, canPlay: true, publiclyVisible: true, features: NIGHT },
  ...{ baseReleaseId: `r${from}`, baseVersion: from, mergedIntoReleaseId: into ?? null },
});
const FORKS = [
  fork('Night Mode', 'Kit', '8', 2, 'offered'),
  fork('Chain sounds', 'Ari', '6', 1, 'merged', 'r7'),
  fork('Zen', 'Kim', '4', 1, 'open'),
];
const OFFER = {
  ...{ id: 'offer1', title: 'Night Mode changes', from: { id: 'g_night', title: 'Night Mode' } },
  ...{ creatorName: 'Kit', features: NIGHT, estimateSummary: 'An arena after dark, a soundtrack and lanterns' },
};
const quote = (from: number, to: number, remainingPercent: number) => ({
  ...{ sizeClass: 'small', rangeUnits: [from, to], confidence: 'low', fits: to < remainingPercent },
  allowance: { rangePercent: [from, to], remainingPercent, overBalance: to > remainingPercent },
});

/** What the page shows: the game's own maker or a player, with or without copies, and what a merge would cost. */
type State = { player?: boolean; empty?: boolean; cost?: object };
const forks = ({ player, empty, cost }: State, arrive: (page: Page) => Promise<void> = async () => {}): AppFixture => ({
  ...base,
  post: { ...base.post, ...(cost ? { '/api/v1/budget/estimate': cost } : {}) },
  get: {
    ...base.get,
    ...(player ? { '/api/v1/games': { games: played } } : {}),
    ...(player ? { '/api/v1/me': { user: { id: 'u1' }, platformRole: 'none', capability: 'player' } } : {}),
    ...(player
      ? {}
      : {
          '/api/v1/games/g_blobs/access': { users: [] },
          '/api/v1/games/g_blobs/external-source': { imported: false },
        }),
    '/api/v1/games/g_blobs/fork-check': { state: 'ready', refusal: null },
    '/api/v1/games/g_blobs/forks': new Answer(
      {
        ...{ gameTitle: 'Blobs VS Blocks', publicLiveReleaseId: 'r10', forkedFrom: null, forkReleaseId: 'r10' },
        ...{ canOffer: false, canManageForks: !player, history, forks: empty ? [] : FORKS },
        offers: empty || player ? [] : [cost ? OFFER : { ...OFFER, estimateSummary: null }],
      },
      { 'x-ogm-user-id': 'u1', 'x-ogm-capability': player ? 'player' : 'creator', 'x-ogm-platform-role': 'none' },
    ),
  },
  async arrive(page) {
    await openCog(page);
    await page.locator('[data-menu-tool="forks"]').click(timeout);
    await page.getByText('main is v10').waitFor(timeout);
    await arrive(page);
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  },
});
const night = (page: Page) => page.getByRole('button', { name: 'Night Mode fork' }).click(timeout);

/** A game's copies, from ForksTree.dc.html and the states of ForksStates.dc.html. */
export const FORK_FIXTURES: Record<string, AppFixture> = {
  forks: forks({ cost: quote(2, 4, 40) }),
  'forks-detail': forks({ cost: quote(2, 4, 40) }, night),
  'forks-over': forks({ cost: quote(12, 12, 8) }, night),
  'forks-unavailable': forks({}, night),
  'forks-player': forks({ player: true }, night),
  'forks-empty': forks({ empty: true }),
  /* The take never answers, so the page stays at its first step. */
  'forks-merging': forks({ cost: quote(2, 4, 40) }, async (page) => {
    await night(page);
    await page.evaluate(() => {
      const ask = window.fetch.bind(window);
      window.fetch = (...of) => (/\/offers\//u.test(String(of[0])) ? new Promise(() => {}) : ask(...of));
    });
    await page.getByRole('button', { name: 'Review offer' }).click(timeout);
  }),
};
