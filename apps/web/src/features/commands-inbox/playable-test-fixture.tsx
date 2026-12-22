import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, vi } from 'vitest';

import type { GameCommand } from '@ogm/contracts';

import type { GameFrameState, MountGameFrameOptions } from '../editor/frame';
import { resetReviewDrafts } from './drafts';
import { ReviewDeck } from './ReviewDeck';

const gate = vi.hoisted(() => ({ checked: true, words: undefined as string | undefined }));
export { gate };
vi.mock('./review-play-gate', () => ({ useReviewPlayGate: () => gate, CheckedPlayLink: () => null }));

// A gameplay-feel question (#608) is answered by playing each option in the shared review's viewer. The frame itself
// is the host's; these tests stand in for it and check what the viewer asks of it: which build and scenario, when it
// pauses, and what plays next.
export const mounts: Array<{ options: MountGameFrameOptions; pause: ReturnType<typeof vi.fn>; disposed: boolean }> = [];

vi.mock('../editor/frame', () => ({
  mountGameFrame: (options: MountGameFrameOptions) => {
    const mount = { options, pause: vi.fn(), disposed: false };
    mounts.push(mount);
    const iframe = document.createElement('iframe');
    options.container.append(iframe);
    return {
      pause: mount.pause,
      dispose: () => {
        mount.disposed = true;
        iframe.remove();
      },
    };
  },
}));

export function fallSpeedCommand(): GameCommand {
  return {
    job_id: 'j_1',
    ticket: '608',
    title: 'Fall speed',
    command_id: 'cp_1',
    decision_id: 'd_1',
    version: 1,
    question: 'Which fall speed feels right?',
    options: [
      { id: 'slow', label: 'Slow', playable: { scenario: 'scenario=sandbox&speed=slow', seconds: 8 } },
      {
        id: 'medium',
        label: 'Medium',
        playable: { scenario: 'scenario=sandbox&speed=medium', seconds: 5, lead_in: 'one-chain' },
      },
      { id: 'fast', label: 'Fast', playable: { scenario: 'scenario=sandbox&speed=fast', seconds: 4, branch: 'feel' } },
    ],
    recommend: 'medium',
    blocking: false,
    opened_at: '2026-11-07T18:10:00.000Z',
  };
}

export const designUrls: string[] = [];

beforeEach(() => {
  Object.assign(gate, { checked: true, words: undefined });
  mounts.length = 0;
  designUrls.length = 0;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      // The deck loads and saves its vote drafts beside the game's design (#631).
      if (url.includes('/review-drafts')) {
        return new Response(JSON.stringify({ drafts: [] }), { headers: { 'content-type': 'application/json' } });
      }
      if (url.endsWith('/editor/scenes')) {
        return new Response(JSON.stringify({ scenes: [] }), { headers: { 'content-type': 'application/json' } });
      }
      if (!url.includes('/branches/')) return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 });
      designUrls.push(url);
      return new Response(JSON.stringify({ rev: 1, buildId: 'b_live', doc: { entities: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  resetReviewDrafts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

export async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

export function ready(index: number) {
  act(() => mounts[index]!.options.onState?.({ bridgeState: 'ready', dropped: 0 } satisfies GameFrameState));
}

export async function openSlowOption(command = fallSpeedCommand()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReviewDeck gameId="g_1" command={command} />
    </QueryClientProvider>,
  );
  await advance(0);
  expect(mounts).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Slow' }));
}

export async function renderDeck() {
  await openSlowOption();
  await playOption();
}

export async function playOption() {
  const play = within(screen.getByRole('dialog')).getByRole('button', { name: 'Play' });
  play.focus();
  fireEvent.click(play);
  await advance(0);
}
