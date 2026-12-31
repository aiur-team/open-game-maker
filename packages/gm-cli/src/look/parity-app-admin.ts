import type { AppFixture } from './parity-app-logo.js';
import { settle } from './parity-app-play.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };

async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}
const showing = (text: string) => async (page: Page) => {
  await page.getByText(text, { exact: true }).first().waitFor(timeout);
  await rest(page);
};

/* The boards name real people in places; the fixtures have stand-ins, and no part compares such a row. */
const user = (name: string | null, role: string, email = `${name?.toLowerCase()}@example.com`) => ({
  email,
  role,
  name,
  addedBy: 'u1',
  /* The board's invites went out on the day of the picture. */
  addedAt: name ? '2026-11-20T12:00:00.000Z' : '2026-12-01T08:00:00.000Z',
  lastSignInAt: name ? '2026-12-01T09:00:00.000Z' : null,
});
const owner = user('Kit', 'admin', 'kim@example.com');
const maker = user('Kim', 'maker', 'maker@example.com');
const player = user('[Player]', 'player', 'player@example.com');
const account = (userId: string, { email, role }: typeof owner, left: number) => ({
  userId,
  email,
  role,
  dailyMicroUsd: 1_000_000,
  remainingMicroUsd: left * 10_000,
});
const mail = (id: string, subject: string, to: string, createdAt: string, opened: boolean) => ({
  id,
  subject,
  to,
  createdAt,
  openedAt: opened ? createdAt : null,
  text: `${subject} on Open Game Maker.\n\nOpen the link on your phone to join: [invite link]`,
});
const outbox = [
  mail('m1', 'Kit invited you to play Dusk Helm', '[tester one email]', '2026-12-01T10:42:00Z', false),
  mail('m2', 'Your sign-in link', '[tester two email]', '2026-12-01T09:15:00Z', false),
  mail('m3', 'You are invited to Open Game Maker', '[tester two email]', '2026-11-30T09:00:00Z', true),
  mail('m4', 'Your sign-in link', '[player email]', '2026-11-27T09:00:00Z', true),
  mail('m5', 'Kit invited you to play Blobs VS Blocks', '[player email]', '2026-11-27T08:00:00Z', true),
  mail('m6', 'Your sign-in link', '[tester one email]', '2026-11-02T09:00:00Z', true),
];
const base = {
  '/api/v1/me': { user: { id: 'u1', email: 'kim@example.com' }, platformRole: 'admin', capability: 'creator' },
  '/api/v1/me/review-games': { games: [] },
  '/api/v1/jobs': { jobs: [] },
  '/api/v1/admin/mail': { mail: outbox },
  '/api/v1/admin/mail?unopened=1': { mail: outbox.slice(0, 2) },
  '/api/v1/admin/mail/m1': { message: outbox[0] },
  '/api/v1/admin/budget': {
    dayMicroUsd: 0,
    platformCapMicroUsd: 0,
    resetsAt: '2026-12-02T00:00:00Z',
    unitLabel: 'coins',
    microUsdPerUnit: 1,
    slots: { new_game: 4, edit: 8 },
    inUse: { new_game: 2, edit: 5 },
    queued: [],
    accounts: [account('u1', owner, 62), account('u2', maker, 30)],
  },
};
const people = (users: object[]) => ({ ...base, '/api/v1/admin/users': { users } });

const directory = [
  owner,
  user('Ari', 'maker'),
  maker,
  player,
  user('[Tester]', 'player', 'tester@example.com'),
  user(null, 'player', '[tester three email]'),
];
async function fillImport(page: Page, checkout: string) {
  for (const [label, value] of [
    ['Title', 'Rat King'],
    ['Repository', 'example/open-games'],
    ['Folder', 'games/rat-king'],
    ['Port', '4031'],
    ['Checkout', checkout],
  ] as const)
    await page.getByLabel(label, { exact: true }).fill(value, timeout);
}

/** The people and the mail that an admin looks after. */
export const ADMIN_FIXTURES: Record<string, AppFixture> = {
  admin: {
    head: 'h1',
    post: {},
    get: people([
      owner,
      maker,
      player,
      user(null, 'player', '[tester one email]'),
      user(null, 'maker', '[tester two email]'),
    ]),
    arrive: showing('All agents'),
  },
  'admin-users': { head: 'h1', post: {}, get: people(directory), arrive: showing('[Tester]') },
  'admin-user': {
    head: 'h1',
    post: {},
    get: people(directory),
    async arrive(page) {
      await page.getByRole('button', { name: 'Kim Maker' }).click(timeout);
      await page.getByRole('dialog', { name: 'Kim' }).waitFor(timeout);
      await settle(page);
      await rest(page);
    },
  },
  'admin-invite': {
    head: 'h1',
    post: {},
    get: people([owner]),
    async arrive(page) {
      await page.getByRole('button', { name: 'Invite user' }).click(timeout);
      await page.getByRole('button', { name: 'Send invite' }).waitFor(timeout);
      await rest(page);
    },
  },
  'admin-import': {
    head: 'h1',
    post: {},
    get: people([owner]),
    async arrive(page) {
      await fillImport(page, '~/games/open-games');
      await rest(page);
    },
  },
  'admin-import-done': {
    head: 'h1',
    post: {
      '/api/v1/admin/games/import': {
        id: 'rat',
        slug: 'rat-king',
        ownerId: 'u1',
        title: 'Rat King',
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: '2026-12-01T12:00:00Z',
        delistedAt: null,
        descriptionCheck: 'declared',
        repo: { owner: 'example', name: 'open-games', url: 'https://github.com/example/open-games' },
        daemon: { slug: 'rat-king', port: 4031, repo: 'example/open-games', checkoutPath: '~/games/open-games' },
      },
    },
    get: people([owner]),
    async arrive(page) {
      await fillImport(page, '/games/open-games');
      await page.getByRole('button', { name: 'Import', exact: true }).click(timeout);
      await page.getByRole('button', { name: 'Import another' }).waitFor(timeout);
      await rest(page);
    },
  },
  'admin-mail': { head: 'h1', post: {}, get: base, arrive: showing('Your sign-in link') },
  'admin-mail-open': { head: 'h1', post: {}, get: base, arrive: showing('Mark opened') },
};
