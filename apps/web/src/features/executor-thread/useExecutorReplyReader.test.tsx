import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useThreadStore } from './thread';
import { useExecutorReplyReader } from './useExecutorReplyReader';

const fake = vi.hoisted(() => ({ push: vi.fn(), dispose: vi.fn() }));
vi.mock('../voice-preferences/reply-reader', () => ({ createReplyReader: () => fake }));
beforeEach(() => vi.clearAllMocks());

it('reads only the active creator’s Executor replies while the thread is open', () => {
  useThreadStore.setState({ owner: 'creator', journal: [], loaded: true });
  const view = renderHook(() => useExecutorReplyReader('creator', true));
  act(() =>
    useThreadStore.setState({
      owner: 'other',
      journal: [{ id: 'one', role: 'executor', text: 'Private', created_at: '2026-11-30T00:00:00Z', attachments: [] }],
    }),
  );
  expect(fake.push).not.toHaveBeenCalled();
  act(() =>
    useThreadStore.setState({
      owner: 'creator',
      journal: [
        { id: 'two', role: 'operator', text: 'Mine', created_at: '2026-11-30T00:00:00Z', attachments: [] },
        { id: 'three', role: 'executor', text: 'Reply', created_at: '2026-11-30T00:00:01Z', attachments: [] },
      ],
    }),
  );
  expect(fake.push).toHaveBeenCalledOnce();
  expect(fake.push).toHaveBeenCalledWith(expect.objectContaining({ id: 'executor:three', text: 'Reply' }));
  view.unmount();
  expect(fake.dispose).toHaveBeenCalledOnce();
  useThreadStore.setState({ owner: undefined, journal: [] });
});

it('baselines loaded history before reading new messages regardless of client clock', () => {
  useThreadStore.setState({ owner: 'creator', journal: [], loaded: false });
  const view = renderHook(() => useExecutorReplyReader('creator', true));
  const historical = {
    id: 'history',
    role: 'executor' as const,
    text: 'Old',
    created_at: '2099-01-01T00:00:00Z',
    attachments: [],
  };
  act(() => useThreadStore.setState({ loaded: true, journal: [historical] }));
  expect(fake.push).not.toHaveBeenCalled();
  act(() =>
    useThreadStore.setState({
      journal: [historical, { ...historical, id: 'fresh', text: 'New', created_at: '2000-01-01T00:00:00Z' }],
    }),
  );
  expect(fake.push).toHaveBeenCalledWith(expect.objectContaining({ id: 'executor:fresh', text: 'New' }));
  view.unmount();
  useThreadStore.setState({ owner: undefined, journal: [], loaded: false });
});
