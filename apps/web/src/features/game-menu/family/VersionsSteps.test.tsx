import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MergePlan } from '@ogm/contracts/browser';

import { versionsRoutes } from '../../../routes/game/versions/route';
import { rawControls } from '../../../test/library-controls';
import { loadScreens } from '../../../test/load-screens';
import { useDock } from '../../build-chat/dock';

const session = vi.hoisted(() => ({ user: 'owner' }));
const editor = vi.hoisted(() => ({
  acquireLease: vi.fn(),
  getDesignSnapshot: vi.fn(),
  listJobs: vi.fn(),
  releaseLease: vi.fn(),
}));
vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: session.user } } }) }));
vi.mock('../../editor/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../editor/api')>()),
  ...editor,
}));
vi.mock('../../../routes/game/merge/FramePreview', () => ({
  FramePreview: ({ snapshot }: { snapshot: { buildId: string } }) => <span>Frame of {snapshot.buildId}</span>,
}));

const release = (n: number) => ({
  id: `r${n}`,
  version: `${n}.0.0`,
  buildId: `b${n}`,
  publishedAt: '2026-12-01T12:00:00Z',
  changelog: { summary: `Change ${n}`, items: [] },
});
const branch = (id: string, name: string, more = {}) => ({
  id,
  name,
  status: 'active',
  version: '3.0.0',
  latestBuildId: null,
  ...more,
});
const difference = (n: number, more = {}) => ({
  id: `c${n}`,
  path: `/entities/door${n}/props/locked`,
  entityId: `door${n}`,
  controlId: 'locked',
  kind: 'both_changed',
  ours: { path: '/locked', before: 'Hall', after: 'Gate', txId: 'ours' },
  theirs: { path: '/locked', before: 'Hall', after: 'Clearing', txId: 'theirs' },
  ...more,
});

let answers: Record<string, unknown>;
let plan: MergePlan;
const fetcher = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();
const sent = (end: string) => fetcher.mock.calls.filter(([url, init]) => url.endsWith(end) && init?.method === 'POST');
const bodyOf = (end: string) => JSON.parse(String(sent(end)[0]![1]!.body)) as unknown;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeAll(() => Promise.all(versionsRoutes.map(loadScreens)));

beforeEach(() => {
  session.user = 'owner';
  useDock.getState().reset();
  plan = {
    id: 'm1',
    gameId: 'g1',
    sourceBranchId: 'forest',
    targetBranchId: 'main',
    baseRev: 2,
    auto: [],
    conflicts: [difference(1), difference(2)],
    code: 'clean',
    status: 'resolving',
  } as unknown as MergePlan;
  answers = {
    '/games/g1': { id: 'g1', ownerId: 'owner', visibility: 'listed', releaseState: 'released', canManageRelease: true },
    '/releases': { releases: [release(1), release(2)] },
    '/branches': { branches: [branch('main', 'main', { latestBuildId: 'b3' }), branch('forest', 'forest')] },
    '/builds': { builds: [{ id: 'b3', branchId: 'main', status: 'tested', artifact: 'present' }] },
    '/previews': { previews: [] },
    '/publish-checks': { records: [] },
    '/publish-preview': { version: '3.0.0', rev: 1, liveReleaseId: 'r2', changelog: { summary: 'A door', items: [] } },
    '/rollback-preview': { affectedSaves: 2 },
    '/rollback': { id: 'r3' },
    '/merges': () => plan,
    '/m1': () => plan,
    '/resolve-all': () => {
      plan = { ...plan, conflicts: plan.conflicts.map((conflict) => ({ ...conflict, resolution: 'theirs' })) };
      return plan;
    },
    '/preview': () => {
      plan = { ...plan, status: 'previewing', previewBuildId: 'joined' };
      return { previewBuildId: 'joined', rev: 3, doc: { schemaVersion: 1, globals: {}, entities: {} } };
    },
    '/land': { rev: 4 },
    '/abandon': () => ({ ...plan, status: 'abandoned' }),
    '/archive': {},
  };
  fetcher.mockReset().mockImplementation(async (input) => {
    const url = String(input).split('?')[0]!;
    if (url.includes('/conflicts/')) return json(plan);
    const key = Object.keys(answers).find((end) => url.endsWith(end));
    const answer = key === undefined ? undefined : answers[key];
    const value: unknown = await (typeof answer === 'function' ? (answer as () => unknown)() : answer);
    return value instanceof Response ? value : value === undefined ? json({ error: 'not_found' }, 404) : json(value);
  });
  vi.stubGlobal('fetch', fetcher);
  editor.getDesignSnapshot.mockImplementation(async (_game: string, id: string) => ({
    buildId: `${id}-build`,
    rev: 2,
    doc: { schemaVersion: 1, globals: {}, entities: {} },
  }));
  editor.listJobs.mockResolvedValue({ jobs: [] });
  editor.acquireLease.mockResolvedValue({ ok: true, lease: { token: 8, expiresAt: '2026-11-02T12:00:00.000Z' } });
  editor.releaseLease.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

let at = '';
function Where() {
  const { pathname, search } = useLocation();
  at = pathname + search;
  return null;
}
const open = (address: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/g/g1${address}`]}>
        <Where />
        <Routes>
          <Route path="/g/:gameId">
            <Route index element={<p>Game</p>} />
            {versionsRoutes.map((route) => (
              <Route key={route.path} {...route} />
            ))}
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const title = (name: string) => screen.findByRole('heading', { name });

describe('the addresses of the old pages', () => {
  it.each([
    ['/releases', '/versions?open=main'],
    ['/releases?action=publish', '/versions?step=publish'],
    ['/releases?action=rollback', '/versions?open=earlier'],
    ['/merge?source=forest&target=main', /^\/g\/g1\/versions\?step=merge&target=main&(source=forest|plan=m1)/],
    ['/merge/m1?target=main', '/versions?step=merge&target=main&plan=m1'],
    ['/merge', '/versions'],
  ])('%s opens the window at its step', async (old, now) => {
    open(old);
    expect(await screen.findByRole('dialog', { name: 'Versions' })).toBeVisible();
    if (typeof now === 'string') expect(at).toBe(`/g/g1${now}`);
    else expect(at).toMatch(now);
  });

  it('opens the row that the address names, and goes back to the game with that version', async () => {
    open('/versions?v=forest');
    expect(await screen.findByRole('button', { name: 'forest' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(button('Back'));
    expect(at).toBe('/g/g1?v=forest');
  });
});

describe('who may publish, roll back and merge', () => {
  const none = () => {
    expect(screen.queryByRole('button', { name: /^(Publish|Roll back|Merge|Bring main)/ })).toBeNull();
  };
  it.each([
    '?open=main&v=forest',
    '?open=earlier',
    '?step=publish',
    '?step=rollback&release=r1',
    '?step=merge&target=main&plan=m1',
  ])('shows none of the three to a maker who does not own the game (%s)', async (query) => {
    session.user = 'maker';
    open(`/versions${query}`);
    await screen.findByRole('button', { name: /^v1/ });
    await act(async () => {});
    expect(screen.getByRole('heading', { name: 'Versions' })).toBeVisible();
    none();
    expect(fetcher.mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET')).toEqual([]);
  });

  it('shows them to an administrator of a game that someone else owns', async () => {
    session.user = 'admin';
    answers['/games/g1'] = { ...(answers['/games/g1'] as object), canManageAccess: true };
    open('/versions?open=main&v=forest');
    await waitFor(() => expect(button('Publish')).toBeEnabled());
    expect(button('Merge forest')).toBeEnabled();
  });
});

describe('the list', () => {
  it('keeps Publish off without a tested build of main, and says so', async () => {
    answers['/builds'] = { builds: [{ id: 'b3', branchId: 'main', status: 'failed', artifact: 'present' }] };
    open('/versions?open=main');
    expect(await screen.findByText('No tested build to publish')).toBeVisible();
    expect(button('Publish')).toBeDisabled();
  });

  it('offers a sixth version only once one is archived', async () => {
    const five = ['main', 'a', 'b', 'c', 'd'].map((name) => branch(name, name));
    answers['/branches'] = { branches: five };
    const view = open('/versions?open=main');
    expect(await screen.findByRole('button', { name: 'New version' })).toBeDisabled();
    view.unmount();
    answers['/branches'] = { branches: [...five.slice(0, 4), branch('d', 'd', { status: 'archived' })] };
    open('/versions?open=main');
    expect(await screen.findByRole('button', { name: 'New version' })).toBeEnabled();
  });

  it('archives a version after a question, once', async () => {
    open('/versions?v=forest');
    fireEvent.click(await screen.findByRole('button', { name: 'Archive forest' }));
    const question = within(screen.getByRole('dialog', { name: /^Archive/ }));
    const confirm = question.getByRole('button', { name: /^Archive/ });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(sent('/archive')).toHaveLength(1));
  });

  it('shows what was checked before a publish', async () => {
    answers['/publish-checks'] = {
      records: [
        {
          id: 'p1',
          createdAt: '2026-12-01T12:00:00Z',
          result: 'pass',
          surface: 'web',
          publishResult: 'published',
          gitSha: 'abc123',
          sizes: ['390x844'],
          checks: [{ name: 'input', result: 'pass' }],
        },
      ],
    };
    open('/versions?v=forest');
    fireEvent.click(await screen.findByRole('button', { name: 'Publish checks' }));
    expect(screen.getByText('Commit abc123')).toBeVisible();
    expect(screen.getByText('input: pass')).toBeVisible();
  });
});

describe('roll back', () => {
  it('waits for the count of saves, then rolls back and returns to the list', async () => {
    let count!: (value: unknown) => void;
    answers['/rollback-preview'] = () => new Promise((resolve) => (count = resolve));
    open('/versions?step=rollback&release=r1');
    expect(await title('Back to v1.0.0')).toBeVisible();
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    // Off, but a controller can already step onto it.
    expect(button('Roll back')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Roll back')).toHaveAttribute('aria-busy', 'true');
    expect(button('Roll back')).toBeEnabled();
    fireEvent.click(button('Roll back'));
    expect(sent('/rollback')).toEqual([]);
    await act(async () => count({ affectedSaves: 3 }));
    expect(await screen.findByText('3 saves stop loading until you publish again.')).toBeVisible();
    fireEvent.click(button('Roll back'));
    expect(await title('Versions')).toBeVisible();
    expect(bodyOf('/rollback')).toEqual({ releaseId: 'r1' });
    await waitFor(() => expect(at).toBe('/g/g1/versions'));
  });

  it('does not speak of saves when none stop loading, and leaves a double press without effect', async () => {
    answers['/rollback-preview'] = { affectedSaves: 0 };
    open('/versions?open=earlier');
    fireEvent.click(await screen.findByRole('button', { name: 'Roll back to v1.0.0' }));
    const confirm = button('Roll back');
    await waitFor(() => expect(screen.queryByText('Checking saves…')).toBeNull());
    // The second press of a finger or a mouse. The button never looks off for it: a controller would stay stuck on Back.
    fireEvent.click(confirm, { detail: 1 });
    expect(sent('/rollback')).toEqual([]);
    expect(screen.queryByText(/save/u)).toBeNull();
    expect(confirm).toBeEnabled();
    expect(confirm).not.toHaveAttribute('aria-disabled');
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    fireEvent.click(confirm, { detail: 1 });
    await waitFor(() => expect(sent('/rollback')).toHaveLength(1));
  });

  it("takes a key's or a controller's press at once", async () => {
    answers['/rollback-preview'] = { affectedSaves: 0 };
    open('/versions?open=earlier');
    fireEvent.click(await screen.findByRole('button', { name: 'Roll back to v1.0.0' }));
    await waitFor(() => expect(screen.queryByText('Checking saves…')).toBeNull());
    fireEvent.click(button('Roll back'));
    await waitFor(() => expect(sent('/rollback')).toHaveLength(1));
  });

  it('offers no way back to the version that is live', async () => {
    open('/versions?step=rollback&release=r2');
    expect(await screen.findByRole('button', { name: /^v2/ })).toBeVisible();
    await waitFor(() => expect(at).toBe('/g/g1/versions'));
    expect(screen.getByRole('heading', { name: 'Versions' })).toBeVisible();
  });
});

const at1 = '/versions?step=merge&target=main&plan=m1';
const merge = () => button('Merge');

describe('merge', () => {
  it('stays off until every difference has a choice', async () => {
    open(at1);
    expect(await title('Merge forest')).toBeVisible();
    const left = await screen.findByRole('button', { name: /Gate/ });
    expect(left).toHaveTextContent('Frame of forest-build');
    expect(button(/Clearing/)).toHaveTextContent('Frame of main-build');
    expect(merge()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(merge());
    fireEvent.click(left);
    await waitFor(() => expect(left).toHaveAttribute('aria-pressed', 'true'));
    expect(merge()).toHaveAttribute('aria-disabled', 'true');
    expect(sent('/preview')).toEqual([]);
    fireEvent.click(button('Next'));
    expect(screen.getByText('2 of 2')).toBeVisible();
    expect(button('Next')).toBeDisabled();
    await waitFor(() => expect(button(/Clearing/)).not.toHaveAttribute('aria-disabled'));
    fireEvent.click(button(/Clearing/));
    await waitFor(() => expect(merge()).not.toHaveAttribute('aria-disabled'));
    expect(rawControls()).toEqual([]);
  });

  it('keeps all of main, builds the result, and lands it under a lease that it gives back', async () => {
    open(at1);
    fireEvent.click(await screen.findByRole('button', { name: 'Keep all of Main' }));
    await waitFor(() => expect(merge()).not.toHaveAttribute('aria-disabled'));
    expect(bodyOf('/resolve-all')).toEqual({ resolution: 'theirs' });
    fireEvent.click(merge());
    expect(await title('Versions')).toBeVisible();
    expect(sent('/preview')).toHaveLength(1);
    expect(bodyOf('/land')).toMatchObject({ token: 8 });
    expect(editor.acquireLease).toHaveBeenCalledWith('g1', 'main', expect.any(String));
    expect(editor.releaseLease).toHaveBeenCalledWith('g1', 'main', expect.any(String), 8);
    expect(button('Main')).toHaveAttribute('aria-expanded', 'true');
  });

  it('says that the version moved, gives the lease back and stays', async () => {
    plan = { ...plan, status: 'previewing', previewBuildId: 'joined', conflicts: [] };
    answers['/land'] = () => json({ error: 'target_moved' }, 409);
    open(at1);
    await screen.findByText('No design conflicts.');
    fireEvent.click(merge());
    expect(await screen.findByRole('alert')).toHaveTextContent('The game changed since you started this merge.');
    expect(at).toBe(`/g/g1${at1}`);
    expect(editor.releaseLease).toHaveBeenCalledWith('g1', 'main', expect.any(String), 8);
  });
});

describe('a merge that is refused because a version changed', () => {
  const custom = () => screen.getByRole('textbox', { name: 'Custom value' });

  it('starts again with one press, and keeps what was typed and chosen where nothing else is new', async () => {
    const resolution = { value: 'Tower' };
    const chosen = [
      difference(1, { resolution }),
      difference(2, { resolution: 'ours' }),
      difference(3, { resolution: 'ours' }),
    ];
    plan = { ...plan, status: 'previewing', previewBuildId: 'joined', conflicts: chosen } as unknown as MergePlan;
    const old = plan;
    const changed = (n: number, more = {}) => ({ ...difference(n, more), id: `n${n}` });
    const later = { ours: { path: '/locked', before: 'Hall', after: 'Bridge', txId: 'later' } };
    let next = {
      ...plan,
      id: 'm2',
      status: 'resolving',
      conflicts: [changed(1, later), changed(2), changed(3, later)],
    };
    const picked: unknown[] = [];
    answers['/m1'] = () => old;
    answers['/m2'] = () => next;
    const wait = [json({ error: 'offer_waits_for_main' }, 409)];
    answers['/merges'] = () => wait.pop() ?? next;
    answers['/land'] = () => json({ error: 'source_moved' }, 409);
    const answer = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (input, init) => {
      const id = /m2\/conflicts\/(\w+)/u.exec(String(input))?.[1];
      if (!id) return answer(input, init);
      const body = JSON.parse(String(init!.body)) as { resolution: unknown };
      picked.push([id, body.resolution]);
      next = { ...next, conflicts: next.conflicts.map((each) => (each.id === id ? { ...each, ...body } : each)) };
      return json(next);
    });
    open(at1);
    await waitFor(() => expect(custom()).toHaveValue('Tower'));
    fireEvent.click(merge());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The version changed since you started this merge. Start again');
    expect(custom()).toHaveValue('Tower');
    fireEvent.click(within(alert).getByRole('button', { name: 'Start again' }));
    expect(await screen.findByText(/Another offer is still being added/u)).toBeVisible();
    expect([at, custom()]).toEqual([`/g/g1${at1}`, expect.objectContaining({ value: 'Tower' })]);
    fireEvent.click(button('Start again'));
    await waitFor(() => expect(at).toContain('plan=m2'));
    expect(bodyOf('/merges')).toEqual({ sourceBranchId: 'forest' });
    expect(picked).toEqual([
      ['n1', resolution],
      ['n2', 'ours'],
    ]);
    await waitFor(() => expect(custom()).toHaveValue('Tower'));
    expect(screen.queryByRole('alert')).toBeNull();
    /* The third has a side that nobody has seen yet. */
    expect(merge()).toHaveAttribute('aria-disabled', 'true');
    expect(sent('/m1/abandon')).toHaveLength(1);
  });
});

describe('what else a merge can do', () => {
  it("shows a fork's offer against this game's own version, never the fork's", async () => {
    plan = { ...plan, sourceGameId: 'copy', sourceBranchId: 'copy_main' };
    open(at1);
    expect(await screen.findByRole('button', { name: /Theirs/ })).toBeVisible();
    await waitFor(() => expect(editor.getDesignSnapshot).toHaveBeenCalledWith('g1', 'main'));
    expect(editor.getDesignSnapshot).not.toHaveBeenCalledWith(expect.anything(), 'copy_main');
  });

  it('tries a failed comparison again', async () => {
    editor.getDesignSnapshot.mockRejectedValueOnce(new Error('snapshot unavailable'));
    open(at1);
    expect(await screen.findByText('Comparison unavailable.')).toBeVisible();
    fireEvent.click(button('Try again'));
    expect(await screen.findByRole('button', { name: /Gate/ })).toBeVisible();
  });

  it('shows a scene that both changed by its name, without a picture that says nothing of it', async () => {
    const side = (after: string) => ({ path: '/saved/scene/cave', before: null, after, txId: 'tx_1' });
    const saved = { kind: 'scene', id: 'cave', name: 'Old well', here: 'deleted', offered: 'changed' };
    const scene = { ...difference(1), saved, ours: side('Changed'), theirs: side('Deleted') };
    plan = { ...plan, conflicts: [scene] } as unknown as MergePlan;
    open(at1);
    const sides = await screen.findByRole('group', { name: 'Scene Old well' });
    expect(within(sides).getByRole('button', { name: /Deleted/ })).toBeInTheDocument();
    expect(sides.querySelector('iframe')).toBeNull();
  });

  it("opens a code conflict's build after a failed lookup, and keeps Merge off", async () => {
    plan = { ...plan, conflicts: [], code: { conflictJobId: 'job1' } };
    editor.listJobs
      .mockRejectedValueOnce(new Error('jobs unavailable'))
      .mockResolvedValue({ jobs: [{ id: 'job1', state: 'running' }] });
    open(at1);
    expect(await screen.findByText('Conflict build unavailable.')).toBeVisible();
    expect(button('Open conflict build')).toBeDisabled();
    expect(merge()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button('Try again'));
    await waitFor(() => expect(button('Open conflict build')).toBeEnabled());
    fireEvent.click(button('Open conflict build'));
    expect(useDock.getState()).toMatchObject({ view: 'chat', openJobId: 'job1' });
    expect(at).toBe('/g/g1');
  });

  it('abandons once, after a question, and goes to the list', async () => {
    let done!: (value: unknown) => void;
    answers['/abandon'] = () => new Promise((resolve) => (done = resolve));
    open(at1);
    fireEvent.click(await screen.findByRole('button', { name: 'Abandon' }));
    const confirm = button('Abandon merge');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(await screen.findByRole('button', { name: 'Abandoning…' })).toBeDisabled();
    expect(sent('/abandon')).toHaveLength(1);
    await act(async () => done({ ...plan, status: 'abandoned' }));
    expect(await title('Versions')).toBeVisible();
  });

  it('offers both sides only for a removal against a change', async () => {
    const removed = { kind: 'delete_vs_edit', theirs: { path: '/locked', before: 'Hall', txId: 'theirs' } };
    plan = { ...plan, conflicts: [difference(1, removed), difference(2)] } as unknown as MergePlan;
    open(at1);
    fireEvent.click(await screen.findByRole('button', { name: 'Both' }));
    await waitFor(() => expect(button('Both')).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(button('Next'));
    expect(screen.queryByRole('button', { name: 'Both' })).toBeNull();
  });

  it('saves a value of one’s own on leaving the field, but not when the controller’s keyboard takes over', async () => {
    open(at1);
    const field = await screen.findByLabelText('Custom value');
    const keyboard = document.body.appendChild(document.createElement('div'));
    keyboard.dataset.controllerKeyboard = '';
    const key = keyboard.appendChild(document.createElement('button'));
    const resolved = () => fetcher.mock.calls.filter(([url]) => String(url).includes('/conflicts/'));
    fireEvent.blur(field);
    fireEvent.change(field, { target: { value: 'Bridge' } });
    fireEvent.blur(field, { relatedTarget: key });
    expect(resolved()).toEqual([]);
    fireEvent.blur(field);
    await waitFor(() => expect(resolved()).toHaveLength(1));
    expect(String(resolved()[0]![1]!.body)).toContain('Bridge');
    keyboard.remove();
  });
});

describe('the head of a step', () => {
  it('leads back to the list with Escape, and closes the window from there', async () => {
    open('/versions?open=main');
    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    expect(await title('Publish v3.0.0')).toBeVisible();
    expect(at).toBe('/g/g1/versions?step=publish');
    expect(button('Back')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(await title('Versions')).toBeVisible();
    expect(button('Publish')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(at).toBe('/g/g1');
  });
});
