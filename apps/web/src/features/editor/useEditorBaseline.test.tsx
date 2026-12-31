import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { getEditorBaseline } from './api';
import type { EditorBaseline } from './defaults-of';
import { applicableOverrideKeys, useEditorBaseline } from './useEditorBaseline';

vi.mock('./api', () => ({ getEditorBaseline: vi.fn() }));

it('does not use a previous branch baseline while the new branch is loading at the same revision', async () => {
  const doc = { schemaVersion: 1 as const, globals: {}, entities: {} };
  const other = { rev: 4, buildId: 'build', doc, released: false, live: null };
  let resolveNew!: (value: EditorBaseline) => void;
  vi.mocked(getEditorBaseline)
    .mockResolvedValueOnce({ ...other, overrides: ['speed@global'] })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNew = resolve;
        }),
    );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(({ branch }) => useEditorBaseline('game', branch, 4, true), {
    wrapper,
    initialProps: { branch: 'first' },
  });
  await waitFor(() => expect(result.current.data?.overrides).toEqual(['speed@global']));
  rerender({ branch: 'second' });
  expect(result.current.data).toBeUndefined();
  resolveNew({ ...other, overrides: [] });
  await waitFor(() => expect(result.current.data?.overrides).toEqual([]));
});

it('never applies cached persistent override markers to a preview', () => {
  expect(applicableOverrideKeys(true, true, ['speed@global'])).toBeUndefined();
  expect(applicableOverrideKeys(false, true, ['speed@global'])).toEqual(['speed@global']);
  expect(applicableOverrideKeys(false, false, ['speed@global'])).toBeUndefined();
});

it('keeps what players have while the next revision is read, or every saved setting would flash as changed', async () => {
  const doc = { schemaVersion: 1 as const, globals: {}, entities: {} };
  const first = { rev: 4, buildId: 'build', doc, overrides: [], released: true, live: null };
  vi.mocked(getEditorBaseline)
    .mockResolvedValueOnce(first)
    .mockImplementationOnce(() => new Promise(() => undefined));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(({ rev }) => useEditorBaseline('game', 'main', rev, true), {
    wrapper,
    initialProps: { rev: 4 },
  });
  await waitFor(() => expect(result.current.data).toEqual(first));
  rerender({ rev: 5 });
  expect(result.current.data).toEqual(first);
});
