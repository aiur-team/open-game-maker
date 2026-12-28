import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { dispatchGamepadEscape } from '../../../lib/input/gamepad';
import { CogTools } from './GameTools';

vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

const preview = {
  ticket: '12',
  buildId: 'preview-00000000-0000-4000-8000-000000000001',
  createdAt: '2026-12-16T12:00:00.000Z',
  title: 'Boss arena',
};
let app: HTMLElement;

beforeEach(() => {
  app = document.body.appendChild(document.createElement('div'));
  app.id = 'root';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      return Response.json(
        url.endsWith('/previews')
          ? { previews: [preview] }
          : url.endsWith('/releases')
            ? { releases: [] }
            : url.endsWith('/branches')
              ? { branches: [] }
              : url.endsWith('/builds')
                ? { builds: [] }
                : url.endsWith('/me')
                  ? { user: { id: 'owner' }, capability: 'creator', platformRole: 'none' }
                  : {},
      );
    }),
  );
});
afterEach(() => {
  cleanup();
  app.remove();
  vi.unstubAllGlobals();
});

async function openVersions(managementTools: boolean) {
  const onEscape = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CogTools
          game={{ id: 'g1', ownerId: 'owner' }}
          managementTools={managementTools}
          showForks
          onEscape={onEscape}
        />
      </MemoryRouter>
    </QueryClientProvider>,
    { container: app },
  );
  const tile = await screen.findByRole('button', { name: /^Versions/ });
  tile.focus();
  fireEvent.click(tile);
  return { onEscape, tile, window: screen.getByRole('dialog', { name: 'Versions' }) };
}

const ways = {
  Back: (window: HTMLElement) => fireEvent.click(within(window).getByRole('button', { name: 'Back' })),
  Escape: () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }),
  'a controller': () => act(() => void dispatchGamepadEscape()),
  'a tap beside it': (window: HTMLElement) => {
    fireEvent.pointerDown(window);
    fireEvent.click(window);
  },
};

for (const [who, managementTools] of [
  ['a maker', true],
  ['a player with previews', false],
] as const) {
  it.each(Object.entries(ways))(`gives ${who} a window that %s closes`, async (_, leave) => {
    const { onEscape, tile, window } = await openVersions(managementTools);
    expect(app.contains(window)).toBe(false);
    expect(window.querySelector('.mf-panel.is-wide')).not.toBeNull();
    expect(app).toHaveAttribute('inert');
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(within(window).getByRole('button', { name: 'Back' })).toHaveFocus();

    leave(window);

    expect(screen.queryByRole('dialog', { name: 'Versions' })).toBeNull();
    expect(app).not.toHaveAttribute('inert');
    expect(document.documentElement.style.overflow).toBe('');
    expect(tile).toHaveFocus();
    expect(onEscape).not.toHaveBeenCalled();
  });
}

it('keeps the window while a question above it takes Escape', async () => {
  const { window } = await openVersions(true);
  const question = document.body.appendChild(document.createElement('section'));
  question.setAttribute('aria-modal', 'true');

  fireEvent.keyDown(document.body, { key: 'Escape' });

  expect(window).toBeVisible();
  question.remove();
});
