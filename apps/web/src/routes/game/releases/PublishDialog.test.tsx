import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { rawControls } from '../../../test/library-controls';

import { PublishDialog } from './PublishDialog';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PublishDialog', () => {
  it('prefills the server draft, warns for a public repository, and posts the edited public words', async () => {
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const path = input.toString();
      if (path.includes('publish-preview')) {
        return Promise.resolve(
          json({
            version: '3.0.0',
            changelog: { summary: 'A better dungeon', items: [{ kind: 'add', text: 'Added a boss room' }] },
          }),
        );
      }
      if (path.endsWith('/publish') && init?.method === 'POST') return Promise.resolve(json({ id: 'release_new' }));
      return Promise.resolve(json({ error: 'not_found' }, 404));
    });
    vi.stubGlobal('fetch', fetchMock);
    const published = vi.fn();
    renderDialog({ publicRepo: true, onPublished: published });

    const changelog = await screen.findByRole('textbox', { name: 'What changed' }, { timeout: 5_000 });
    await waitFor(() => expect(changelog).toHaveValue('A better dungeon\n\nAdded a boss room'));
    expect(screen.getByText('These words will be public.')).toBeVisible();
    expect(changelog).toHaveClass('ogm-glass-input');
    expect(screen.getByRole('button', { name: 'Publish 3.0.0' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
    expect(rawControls()).toEqual([]);
    fireEvent.change(screen.getByRole('textbox', { name: 'What changed' }), { target: { value: 'Boss room ready' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish 3.0.0' }));

    await waitFor(() => expect(published).toHaveBeenCalledTimes(1));
    const publishCall = fetchMock.mock.calls.find(([path]) => path.toString().endsWith('/publish'));
    expect(publishCall?.[1]).toEqual(
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ buildId: 'build_one', changelog: { summary: 'Boss room ready', items: [] } }),
      }),
    );
  }, 15_000);

  it('says that a merged offer needs a build first, and publishes nothing', async () => {
    const preview = { version: '3.0.0', changelog: { summary: 'Updates', items: [] }, missing: 'offer_needs_build' };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json(preview))),
    );
    renderDialog({ publicRepo: false });
    expect(await screen.findByRole('alert')).toHaveTextContent('They need a new build before this can go live.');
    expect(screen.getByRole('button', { name: 'Publish 3.0.0' })).toBeDisabled();
  });

  it('says how much music the release adds, before it is published', async () => {
    const MB = 1024 * 1024;
    const music = { added: 84 * MB, total: 84 * MB, limit: 256 * MB, estimated: true };
    const preview = { version: '3.0.0', changelog: { summary: 'Updates', items: [] } };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json({ ...preview, music }))),
    );
    renderDialog({ publicRepo: false });
    expect(await screen.findByText('Music added: about 84 MB')).toBeVisible();
    cleanup();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json(preview))),
    );
    renderDialog({ publicRepo: false });
    await screen.findByRole('button', { name: 'Publish 3.0.0' });
    expect(screen.queryByText(/Music added/u)).toBeNull();
  });

  it('keeps a gate refusal and the dialog visible verbatim', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL | Request) =>
        Promise.resolve(
          input.toString().includes('publish-preview')
            ? json({ version: '3.0.0', changelog: { summary: 'Updates', items: [] } })
            : json('asset synty/goblin.glb violates public-pack rule', 422),
        ),
      ),
    );
    renderDialog({ publicRepo: false });

    fireEvent.click(await screen.findByRole('button', { name: 'Publish 3.0.0' }, { timeout: 5_000 }));

    expect(await screen.findByRole('alert')).toHaveTextContent('asset synty/goblin.glb violates public-pack rule');
    expect(screen.getByRole('dialog', { name: 'Publish 3.0.0' })).toBeVisible();
    expect(screen.queryByText('These words will be public.')).not.toBeInTheDocument();
  });
});

describe('a build that did not pass its input check', () => {
  const open = (mayOverride: boolean) => {
    const sent: { path: string; body: { reason?: string } }[] = [];
    let overridden = false;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL | Request, init?: RequestInit) => {
        const path = input.toString();
        if (path.includes('publish-preview'))
          return Promise.resolve(json({ version: '3.0.0', changelog: { summary: 'Updates', items: [] } }));
        sent.push({ path, body: JSON.parse(String(init?.body ?? '{}')) as { reason?: string } });
        if (path.endsWith('/input-override')) {
          overridden = true;
          return Promise.resolve(json({ released: false }, 201));
        }
        const refusal = { error: 'input_check_failed', faults: ['mouse: "New Game" is still there'], mayOverride };
        return Promise.resolve(overridden ? json({ id: 'release_new' }) : json(refusal, 409));
      }),
    );
    const published = vi.fn();
    renderDialog({ publicRepo: false, onPublished: published });
    return { sent, published };
  };
  const press = async () => fireEvent.click(await screen.findByRole('button', { name: 'Publish 3.0.0' }));

  it('says what failed, and offers a maker no way around it', async () => {
    open(false);
    await press();
    expect(await screen.findByRole('alert')).toHaveTextContent('mouse: "New Game" is still there');
    expect(screen.queryByRole('textbox', { name: /without the check/u })).toBeNull();
  });

  it('lets the owner publish it with a reason', async () => {
    const { sent, published } = open(true);
    await press();
    fireEvent.change(await screen.findByRole('textbox', { name: /without the check/u }), {
      target: { value: 'The family plays it tonight' },
    });
    await press();
    await waitFor(() => expect(published).toHaveBeenCalled());
    const override = sent.find(({ path }) => path.endsWith('/builds/build_one/input-override'));
    expect(override?.body.reason).toBe('The family plays it tonight');
  });
});

describe('Save as default in the PublishDialog', () => {
  it('publishes what its list shows, and shows a new list when somebody changed the game meanwhile', async () => {
    const lists = [
      {
        version: '3.0.1',
        rev: 7,
        liveReleaseId: 'rel_1',
        changelog: { summary: 'Hearts', items: [{ kind: 'change', text: 'Hearts' }] },
      },
      {
        version: '3.0.1',
        rev: 8,
        liveReleaseId: 'rel_2',
        changelog: { summary: 'Speed', items: [{ kind: 'change', text: 'Speed' }] },
      },
    ];
    const sent: { rev?: number; liveReleaseId?: string; changelog: { summary: string } }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL | Request, init?: RequestInit) => {
        const path = input.toString();
        if (path.includes('publish-preview')) return Promise.resolve(json(lists[sent.length]));
        if (!path.endsWith('/publish')) return Promise.resolve(json({ error: 'not_found' }, 404));
        sent.push(JSON.parse(String(init?.body)));
        return Promise.resolve(
          sent.length === 1 ? json({ error: 'design_superseded' }, 409) : json({ state: 'checking' }, 202),
        );
      }),
    );
    const published = vi.fn();
    renderDialog({ publicRepo: false, onPublished: published, asListed: true });
    const words = await screen.findByRole('textbox', { name: 'What changed' });
    await waitFor(() => expect(words).toHaveValue('Hearts'));
    fireEvent.click(screen.getByRole('button', { name: 'Publish 3.0.1' }));

    await waitFor(() => expect(words).toHaveValue('Speed'));
    expect(screen.getByRole('alert')).toHaveTextContent(
      /^The game changed while you were saving. Look at the list again.$/u,
    );
    expect(published).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Publish 3.0.1' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Publish 3.0.1' }));
    await waitFor(() => expect(published).toHaveBeenCalledWith(true));
    expect(sent.map(({ rev, liveReleaseId, changelog }) => [rev, liveReleaseId, changelog.summary])).toEqual([
      [7, 'rel_1', 'Hearts'],
      [8, 'rel_2', 'Speed'],
    ]);
  });
});

function renderDialog({
  publicRepo,
  onPublished = vi.fn(),
  asListed,
}: {
  publicRepo: boolean;
  onPublished?: () => void;
  asListed?: boolean;
}) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PublishDialog
        gameId="game"
        buildId="build_one"
        publicRepo={publicRepo}
        asListed={asListed}
        onClose={vi.fn()}
        onPublished={onPublished}
      />
    </QueryClientProvider>,
  );
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
