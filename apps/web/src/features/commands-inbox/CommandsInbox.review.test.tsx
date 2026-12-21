import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { commandFixture } from './fixtures';
import { inboxFixture, renderInbox } from './commands-inbox-test-fixture';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u_1' }, session: { id: 's_1' } } }),
}));

describe('CommandsInbox shared media review', () => {
  it('opens a mixed-media Command in the shared review and answers through the job command route', async () => {
    renderInbox();

    const request = await screen.findByRole('link', { name: 'Build the moon gate, open' });
    expect(request).toHaveAttribute('href', '/game/g_1/review/m_3');
    fireEvent.click(request);
    expect(await screen.findByRole('article', { name: 'Which gate should the courtyard use?' })).toHaveAttribute(
      'data-review-card',
    );
    expect(screen.getByText('Which gate should the courtyard use?')).toBeVisible();
    expect(screen.getByText('Recommended: A: Stone arch')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Open A: Stone arch' }));
    expect(document.querySelector('video')).toHaveAttribute('src', 'https://media.example.test/arch.mp4');

    fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
    expect(inboxFixture.calls.some((call) => call.url.endsWith('/answer'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }));

    await waitFor(() =>
      expect(inboxFixture.calls).toContainEqual({
        url: '/api/v1/jobs/j_1/commands/m_3/answer',
        method: 'POST',
        body: { option_id: 'stone', expected_version: 3, review: { likes: ['stone'], dislikes: [] } },
      }),
    );
  });

  it('answers a Command with no job through the game route and offers no conversation', async () => {
    inboxFixture.commands = [commandFixture({ job_id: null, command_id: 'd_1', decision_id: 'd_1' })];
    renderInbox();

    const request = await screen.findByRole('link', { name: 'Build the moon gate, open' });
    expect(request).toHaveAttribute('href', '/game/g_1/review/d_1');
    expect(screen.queryByRole('button', { name: 'Open Build the moon gate' })).not.toBeInTheDocument();
    fireEvent.click(request);
    fireEvent.click(await screen.findByRole('button', { name: 'A, thumbs up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }));

    await waitFor(() =>
      expect(inboxFixture.calls).toContainEqual({
        url: '/api/v1/games/g_1/commands/d_1/answer',
        method: 'POST',
        body: { option_id: 'stone', version: 3, review: { likes: ['stone'], dislikes: [] } },
      }),
    );
    expect(screen.queryByRole('button', { name: 'Open Build the moon gate' })).not.toBeInTheDocument();
  });

  // Mixed media uses the shared review. An aiur clip may carry no duration and no poster; it is still a clip,
  // never an image tag pointing at its URL.
  it('opens a posterless aiur clip in the shared review viewer as a clip', async () => {
    const command = commandFixture({ job_id: null, command_id: 'd_1', decision_id: 'd_1' });
    command.options = [
      {
        id: 'roll',
        label: 'Roll across the floor',
        media: { url: 'https://api.example.test/blobs/sha256/roll', width: 64, height: 48, kind: 'video' },
      },
      { id: 'flat', label: 'Lie flat' },
    ];
    inboxFixture.commands = [command];
    renderInbox();

    const request = await screen.findByRole('link', { name: 'Build the moon gate, open' });
    expect(request.querySelector('video')).toHaveAttribute('src', 'https://api.example.test/blobs/sha256/roll');
    expect(request.querySelector('img')).toBeNull();
    fireEvent.click(request);
    fireEvent.click(await screen.findByRole('button', { name: 'Open A: Roll across the floor' }));
    const viewer = screen.getByRole('dialog');
    expect(viewer.querySelector('video')).toHaveAttribute('src', 'https://api.example.test/blobs/sha256/roll');
    expect(viewer.querySelector('img')).toBeNull();
  });

  it('leaves the Command in place when the answer is refused', async () => {
    inboxFixture.answerStatus = 409;
    renderInbox();

    fireEvent.click(await screen.findByRole('link', { name: 'Build the moon gate, open' }));
    fireEvent.click(await screen.findByRole('button', { name: 'B, thumbs up' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Review note' }), { target: { value: 'Keep the wood' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }));

    await waitFor(() =>
      expect(inboxFixture.calls.some((call) => call.url.endsWith('/commands/m_3/answer'))).toBe(true),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('That answer did not send');
    expect(screen.getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('textbox', { name: 'Review note' })).toHaveValue('Keep the wood');
    expect(screen.getByRole('button', { name: 'Send review' })).toBeEnabled();
  });
});
