import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LoadingLayer } from '../../routes/game/LoadingLayer';
import { PlayFailure } from '../../routes/game/PlayFailure';
import { FrameCover } from './FrameCover';
import { LOCAL_NETWORK_WORDS, localNetworkQuestion } from './local-network';

vi.mock('../editor/api', () => ({ getGame: () => Promise.resolve({}) }));

/** Where the games host is for this computer, whether it answers, and what its user has told Chrome. */
type World = { address: 'public' | 'local'; server: 'on' | 'off' | 'silent'; state: PermissionState };
let world: World;
const permissions = new Set<EventTarget>();
const waiting = new Set<(state: PermissionState) => void>();

const query = vi.fn(({ name }: { name: string }) => {
  if (name !== 'local-network') throw new Error('older versions of Chrome crash here');
  const permission = Object.defineProperty(new EventTarget(), 'state', { get: () => world.state });
  permissions.add(permission);
  return Promise.resolve(permission);
});
/** What Chromium 158 did with each request in a real window (the table in #3901). */
const request = vi.fn((_url: URL, init: RequestInit & { targetAddressSpace?: string }) => {
  return new Promise((resolve, reject) => {
    const refuse = () => reject(new TypeError('Failed to fetch'));
    const settle = (state: PermissionState) => (state === 'granted' ? resolve({ type: 'opaque' }) : refuse());
    init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error));
    if (world.server === 'silent') return;
    if (world.server === 'off' || (init.targetAddressSpace ?? world.address) !== world.address) return refuse();
    if (world.address === 'public') return resolve({ type: 'opaque' });
    if (world.state === 'prompt') waiting.add(settle);
    else settle(world.state);
  });
});
/** Somebody presses Allow or Block, or uses the switch in the menu. */
const answer = (state: PermissionState) =>
  act(async () => {
    world.state = state;
    for (const settle of waiting) settle(state);
    waiting.clear();
    for (const permission of permissions) permission.dispatchEvent(new Event('change'));
    await vi.advanceTimersByTimeAsync(0);
  });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const loading = (container: HTMLElement) => container.querySelector('.game-loading-layer')!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_GAMES_ORIGIN', 'https://games.example.test:10000');
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('navigator', { onLine: true, permissions: { query } });
  /* The real one can't be moved forward. */
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const late = new AbortController();
    setTimeout(() => late.abort(new DOMException('', 'TimeoutError')), ms);
    return late.signal;
  });
  Object.defineProperty(Request.prototype, 'targetAddressSpace', { configurable: true, value: 'unknown' });
  world = { address: 'local', server: 'on', state: 'prompt' };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  permissions.clear();
  waiting.clear();
  query.mockClear();
  request.mockClear();
  delete (Request.prototype as { targetAddressSpace?: string }).targetAddressSpace;
});

describe('localNetworkQuestion', () => {
  const ask = async () => {
    const question = localNetworkQuestion();
    await vi.advanceTimersByTimeAsync(10_000);
    return question;
  };

  it.each<[string, World, string | undefined]>([
    ['the question stands there unanswered', { address: 'local', server: 'on', state: 'prompt' }, 'prompt'],
    ['somebody chose Block', { address: 'local', server: 'on', state: 'denied' }, 'denied'],
    ['somebody chose Allow', { address: 'local', server: 'on', state: 'granted' }, undefined],
    ['the address is public', { address: 'public', server: 'on', state: 'prompt' }, undefined],
    ['the connection is slow', { address: 'public', server: 'silent', state: 'prompt' }, undefined],
    ['the server is off', { address: 'public', server: 'off', state: 'prompt' }, undefined],
    ['the server is off, on the private network', { address: 'local', server: 'off', state: 'prompt' }, undefined],
    ['Block was at home, and this is another network', { address: 'public', server: 'on', state: 'denied' }, undefined],
  ])('when %s', async (_case, now, expected) => {
    world = now;
    expect(await ask()).toBe(expected);
  });

  it('asks the server nothing once the user has allowed it', async () => {
    world.state = 'granted';
    await ask();
    expect(request).not.toHaveBeenCalled();
  });

  it.each<[string, () => void]>([
    /* WebKit answers `prompt` too, but never asks anybody. */
    ['Safari', () => delete (Request.prototype as { targetAddressSpace?: string }).targetAddressSpace],
    ['a browser that refuses the name', () => query.mockRejectedValueOnce(new TypeError('not a valid name'))],
    ['a browser without permissions', () => vi.stubGlobal('navigator', { onLine: true })],
    ['an offline device', () => vi.stubGlobal('navigator', { onLine: false, permissions: { query } })],
    ['an isolated page', () => vi.stubGlobal('crossOriginIsolated', true)],
    ['a games host on this computer', () => vi.stubEnv('VITE_GAMES_ORIGIN', 'http://127.0.0.1:10000')],
    ['a build that names no games host', () => vi.stubEnv('VITE_GAMES_ORIGIN', undefined)],
  ])('says nothing and sends nothing in %s', async (_case, change) => {
    world.state = 'denied';
    change();
    expect(await ask()).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });
});

describe('the loading screen', () => {
  const art = { title: 'Blobs', loadingUrls: { landscape: '/art.png' } };

  it('says under its bar what Chrome asks, after some seconds and until the answer', async () => {
    const { container } = render(<LoadingLayer game={art} />);
    /* The picture waits for the same answer, and so far it has kept the bar out of sight. */
    expect(loading(container)).toHaveClass('is-neutral');
    await pass(2_900);
    expect(screen.queryByRole('status')).toBeNull();
    await pass(1_200);
    expect(screen.getByRole('status')).toHaveTextContent(LOCAL_NETWORK_WORDS.prompt);
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(loading(container)).not.toHaveClass('is-neutral');
    /* The picture that says which game it is waits too, so its name stands there until it comes (#3834). */
    expect(container.querySelector('.game-loading-title')).toHaveTextContent('Blobs');
    fireEvent.load(container.querySelector('.game-loading-art img')!);
    expect(container.querySelector('.game-loading-title')).toBeNull();
    await answer('granted');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows the way back as soon as somebody chooses Block, and no sign of the refused picture', async () => {
    const { container } = render(<LoadingLayer game={art} />);
    await pass(4_100);
    await answer('denied');
    fireEvent.error(container.querySelector('.game-loading-art img')!);
    expect(screen.getByRole('status')).toHaveTextContent(LOCAL_NETWORK_WORDS.denied);
    expect(container.querySelector('.game-loading-art')).toBeNull();
  });

  it.each<[string, PermissionState, string | undefined]>([
    ['Allow', 'granted', undefined],
    ['Block', 'denied', LOCAL_NETWORK_WORDS.denied],
  ])('knows an answer that comes while it still checks: %s', async (_button, state, words) => {
    render(<LoadingLayer game={art} />);
    await pass(3_999);
    /* The waiting request is about to be given up, and has not heard of the click yet. */
    world.state = state;
    await pass(10_000);
    expect(screen.queryByRole('status')?.textContent).toBe(words);
  });

  it.each<[string, World]>([
    ['a slow connection', { address: 'public', server: 'silent', state: 'prompt' }],
    ['a public address', { address: 'public', server: 'on', state: 'prompt' }],
  ])('looks as before on %s, however long it takes', async (_case, now) => {
    world = now;
    const { container } = render(<LoadingLayer game={art} />);
    await pass(60_000);
    expect(screen.queryByRole('status')).toBeNull();
    expect(loading(container)).toHaveClass('is-neutral');
  });

  it('asks nothing for a game that is only announced', async () => {
    render(<LoadingLayer game={art} comingSoon />);
    await pass(10_000);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('the screen with Try again', () => {
  const start = vi.fn();
  afterEach(() => start.mockClear());

  it('shows the way back after Block, and starts the game by itself once it is taken', async () => {
    world.state = 'denied';
    render(<PlayFailure game={{ title: '' }} code="owned-data-frame" onRetry={start} />);
    await pass(10);
    expect(screen.getByRole('alert')).toHaveTextContent(`The game could not load.${LOCAL_NETWORK_WORDS.denied}`);
    expect(start).not.toHaveBeenCalled();
    await answer('granted');
    expect(start).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(LOCAL_NETWORK_WORDS.denied)).toBeNull();
  });

  it('keeps the button for everybody who would rather press it', async () => {
    world.state = 'denied';
    render(<PlayFailure game={{ title: '' }} code="owned-data-frame" onRetry={start} />);
    await pass(10);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(start).toHaveBeenCalledTimes(1);
  });

  it.each<[string, string, World]>([
    ['a server that is off', 'owned-data-frame', { address: 'public', server: 'off', state: 'prompt' }],
    ['a game this device can’t run', 'runtime-unsupported', { address: 'local', server: 'on', state: 'denied' }],
  ])('says nothing new about %s, and never starts by itself', async (_case, code, now) => {
    world = now;
    render(<PlayFailure game={{ title: '' }} code={code} onRetry={start} />);
    await pass(60_000);
    expect(screen.getByRole('alert')).not.toHaveTextContent('local network');
    expect(start).not.toHaveBeenCalled();
  });
});

it('gives a preview card the true reason, not “only on the private preview”, and asks nobody twice', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FrameCover gameId="g1" state="connecting" />
    </QueryClientProvider>,
  );
  await pass(1_100);
  expect(screen.getByRole('status')).toHaveTextContent(LOCAL_NETWORK_WORDS.prompt);
  /* Somebody closes the question without an answer. Each new request would bring it back. */
  const asked = request.mock.calls.length;
  await pass(60_000);
  expect(request).toHaveBeenCalledTimes(asked);
  await answer('denied');
  expect(screen.getByRole('status')).toHaveTextContent(LOCAL_NETWORK_WORDS.denied);
  await answer('granted');
  await pass(10);
  expect(screen.queryByRole('status')).toBeNull();
});
