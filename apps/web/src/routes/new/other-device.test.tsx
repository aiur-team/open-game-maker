import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { scopeTransport } from '../../features/scope-chat/transport';
import { NewGameScreen, route } from './route';

const signedIn = vi.hoisted(() => ({ id: 'kim' }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: signedIn } }) }));
vi.mock('../admin/api', () => ({
  useAdminMe: () => ({ data: { user: signedIn, capability: 'creator' }, attested: true }),
}));

beforeAll(() => NewGameScreen.load());

/** The studio's answers, as services/api/src/unfinished-new-game/routes.ts gives them. */
type Save = { base?: string; sent: string[]; version: string; picks: unknown };
let copies: Map<string, Save & { savedAt: string }>;
let online: boolean;
async function studio(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!online) throw new TypeError('offline');
  if (!String(input).endsWith('/new-game/unfinished')) return Response.json([]);
  const { id } = signedIn;
  const headers = { 'x-ogm-user-id': id };
  const copy = copies.get(id);
  if (init?.method === 'PUT') {
    const save = JSON.parse(String(init.body)) as Save;
    if (copy ? ![save.base, ...save.sent, save.version].includes(copy.version) : save.base)
      return Response.json({ error: 'unfinished_game_moved' }, { status: 409, headers });
    copies.set(id, { ...save, savedAt: new Date().toISOString() });
  } else if (init?.method === 'DELETE') copies.delete(id);
  else return Response.json({ unfinished: copy ?? null }, { headers });
  return new Response(null, { status: 204, headers });
}

/** Each device has its own storage; picking one up puts the other down, as a maker with a phone and a computer does. */
type Device = Record<string, string>;
let inHand: Device | undefined;
function putDown() {
  cleanup();
  if (inHand) Object.assign(inHand, { ...localStorage });
  for (const key of Object.keys(inHand ?? {})) if (localStorage.getItem(key) === null) delete inHand![key];
  inHand = undefined;
  localStorage.clear();
}
async function openOn(device: Device, entry = '/new') {
  putDown();
  inHand = device;
  for (const [key, value] of Object.entries(device)) localStorage.setItem(key, value);
  const router = createMemoryRouter([{ path: '/new', element: route.element }], { initialEntries: [entry] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(container).not.toBeEmptyDOMElement());
  return () => `${router.state.location.pathname}${router.state.location.search}`;
}

const button = (name: string) => screen.getByRole('button', { name });
const offer = () => screen.queryByRole('dialog', { name: 'Continue your new game?' });
const saved = (pick: string) =>
  waitFor(() => expect(JSON.stringify(copies.get(signedIn.id)?.picks)).toContain(pick), { timeout: 3_000 });

beforeEach(() => {
  localStorage.clear();
  signedIn.id = 'kim';
  copies = new Map();
  online = true;
  vi.stubGlobal('fetch', vi.fn(studio));
  vi.spyOn(scopeTransport, 'abandonSession').mockResolvedValue(undefined);
});
afterEach(() => {
  putDown();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('offers a game begun on the phone on the computer, with its picks and step, and to no other maker (#5135)', async () => {
  const [phone, computer]: Device[] = [{}, {}];
  await openOn(phone!);
  fireEvent.click(button('Adventure'));
  fireEvent.click(button('Next'));
  await saved('"step":"vibe"');

  const address = await openOn(computer!);
  expect(offer()).toBeVisible();
  fireEvent.click(button('Continue'));
  expect(address()).toBe('/new?step=vibe');
  fireEvent.click(button('Back'));
  expect(button('Adventure')).toHaveAttribute('aria-pressed', 'true');

  signedIn.id = 'sam';
  await openOn({});
  expect(offer()).toBeNull();
  expect(button('Adventure')).toHaveAttribute('aria-pressed', 'false');
});

it('goes on from the other device’s copy, even in a tab that was left open at its own step (#5135)', async () => {
  const [phone, computer]: Device[] = [{}, {}];
  await openOn(phone!);
  fireEvent.click(button('Adventure'));
  await saved('adventure');
  await openOn(computer!);
  fireEvent.click(button('Continue'));
  fireEvent.click(button('Next'));
  await saved('"step":"vibe"');

  const address = await openOn(phone!, '/new?step=genre');
  expect(offer()).toBeVisible();
  await waitFor(() => expect(address()).toBe('/new?step=vibe'));
});

it('ends the game on both devices with Start over on one (#5135)', async () => {
  const [phone, computer]: Device[] = [{}, {}];
  await openOn(phone!);
  fireEvent.click(button('Adventure'));
  await saved('adventure');
  await openOn(computer!);
  fireEvent.click(button('Start over'));
  await waitFor(() => expect(copies.size).toBe(0));

  await openOn(phone!, '/new?step=genre');
  expect(offer()).toBeNull();
  expect(button('Adventure')).toHaveAttribute('aria-pressed', 'false');
});

it('works as before without the network, and hands the picks over once it is back (#5135)', async () => {
  const phone: Device = {};
  online = false;
  await openOn(phone);
  fireEvent.click(button('Adventure'));
  await openOn(phone);
  expect(offer()).toBeVisible();
  fireEvent.click(button('Continue'));
  expect(button('Adventure')).toHaveAttribute('aria-pressed', 'true');
  expect(copies.size).toBe(0);

  online = true;
  fireEvent.click(button('Next'));
  await saved('adventure');
});

it('does not offer a game again whose end the server never heard of (#5135)', async () => {
  const phone: Device = {};
  await openOn(phone);
  fireEvent.click(button('Adventure'));
  await saved('adventure');
  await openOn(phone);
  online = false;
  fireEvent.click(button('Start over'));
  await waitFor(() => expect(button('Adventure')).toHaveAttribute('aria-pressed', 'false'));
  online = true;
  await openOn(phone);
  expect(screen.getByText('Adventure').closest('button')).toHaveAttribute('aria-pressed', 'false');
  expect(copies.size).toBe(0);
});
