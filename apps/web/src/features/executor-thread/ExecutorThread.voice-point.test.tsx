import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { VoiceClient } from '@ogm/voice-client';
import { useLayoutEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { ExecutorThread } from './ExecutorThread';
import { useThreadStore } from './thread';
import * as voiceSession from './voice-session';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the crop preview and voice point in sync with or without a crop', async () => {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const body = url.endsWith('/uploads')
        ? { upload_id: 'up_1' }
        : url.endsWith('/voice/token')
          ? { token: 'test', url: 'wss://voice.example.test' }
          : { messages: [], next_after: 0, queued: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:crop';
      }
      static revokeObjectURL() {}
    },
  );
  vi.spyOn(VoiceClient.prototype, 'startFromGesture').mockResolvedValue(undefined);
  const startSession = vi.spyOn(voiceSession, 'startExecutorVoiceSession');
  const previewAtCommit: boolean[] = [];
  function PreviewProbe() {
    const point = useThreadStore((state) => state.pointed);
    useLayoutEffect(() => {
      if (point) previewAtCommit.push(Boolean(document.querySelector('.executor-thread-pointed img')));
    }, [point]);
    return null;
  }
  useThreadStore.setState({ owner: 'u_owner', open: true, pointed: undefined, journal: [], queued: [], local: [] });
  render(
    <>
      <ExecutorThread creatorId="u_owner" title="Executor" context={{}} commands={[]} onOpenCommand={vi.fn()} />
      <PreviewProbe />
    </>,
  );
  const point = { component: 'GlassOrb', label: 'New game', route: '/all', viewport: '390x844@3x', build: 'abc' };
  act(() => useThreadStore.setState({ pointed: { ...point, crop: new Blob(['image'], { type: 'image/webp' }) } }));
  expect(previewAtCommit.at(-1)).toBe(true);
  const composer = document.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await waitFor(() => expect(calls.some((url) => url.endsWith('/voice/token'))).toBe(true));
  const started = await act(async () => composer.adapters.voice!.start({ initialText: '', onEnd: vi.fn() }));
  const session = startSession.mock.results.at(-1)!.value;
  await expect(session.point()).resolves.toMatchObject({
    context: { screen: '/all', element: { component: 'GlassOrb', label: 'New game' } },
    attachment: { upload_id: 'up_1', kind: 'screenshot', mime_type: 'image/webp' },
  });
  await act(async () => {
    session.close();
    await started.stop();
  });
  act(() => useThreadStore.setState({ pointed: point }));
  expect(previewAtCommit.at(-1)).toBe(false);
  const restarted = await act(async () => composer.adapters.voice!.start({ initialText: '', onEnd: vi.fn() }));
  const noCropSession = startSession.mock.results.at(-1)!.value;
  const noCropPoint = await noCropSession.point();
  expect(noCropPoint).toMatchObject({ context: { screen: '/all', element: { component: 'GlassOrb' } } });
  expect(noCropPoint).not.toHaveProperty('attachment');
  expect(calls.filter((url) => url.endsWith('/uploads'))).toHaveLength(1);
  await act(async () => {
    noCropSession.close();
    await restarted.stop();
  });
});
