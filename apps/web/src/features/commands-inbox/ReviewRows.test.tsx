import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameCommand } from '@ogm/contracts';

import { markSent, resetReviewDrafts, useDeckDraft } from './drafts';
import { ReviewRows } from './ReviewRows';
import { CommandOptions } from './CommandOptions';

function command(overrides: Partial<GameCommand> = {}): GameCommand {
  return {
    job_id: 'j_1',
    ticket: '478',
    title: 'Pick the voices',
    command_id: 'cp_1',
    decision_id: 'd_1',
    version: 1,
    question: 'Which voices should Blobs use?',
    options: [
      { id: 'm1', label: 'Mock one', media: { url: 'https://media.example.test/m1.png', width: 320, height: 320 } },
      { id: 'm2', label: 'Mock two', media: { url: 'https://media.example.test/m2.png', width: 320, height: 320 } },
    ],
    recommend: 'm1',
    blocking: true,
    opened_at: '2026-11-04T10:00:00.000Z',
    review_number: 1,
    ...overrides,
  };
}

// Judges one card of a Command's draft the way the deck does, without rendering the deck.
function Judge({ of }: { of: GameCommand }) {
  const [, dispatch] = useDeckDraft(of);
  return (
    <button type="button" onClick={() => dispatch({ type: 'judge', optionId: 'm1', verdict: 'like' })}>
      judge
    </button>
  );
}

afterEach(() => {
  cleanup();
  resetReviewDrafts();
});

describe('ReviewRows', () => {
  it('keeps a sent review visible while removing its inline actions', () => {
    const item = command();
    render(
      <MemoryRouter>
        <ReviewRows commands={[item]} hrefOf={() => '/blobs/review/1'} actions={() => <button>Choose</button>} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Choose' })).toBeInTheDocument();
    act(() => markSent(item));
    expect(screen.getByRole('link', { name: 'Pick the voices, sent' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose' })).not.toBeInTheDocument();
  });

  // The inbox tells the creator at a glance which questions still need them: untouched, started or already sent.
  it('shows each question with its first sample, a short title and its open, draft or sent state', () => {
    const open = command();
    const started = command({ command_id: 'cp_2', title: 'Pick the look', review_number: 2 });
    const sent = command({ command_id: 'cp_3', title: 'Pick the music', review_number: 3 });
    render(
      <MemoryRouter>
        <ReviewRows commands={[open, started, sent]} hrefOf={(c) => `/blobs/review/${c.review_number}`} />
        <Judge of={started} />
      </MemoryRouter>,
    );

    act(() => screen.getByRole('button', { name: 'judge' }).click());
    act(() => markSent(sent));

    expect(screen.getByRole('link', { name: 'Pick the voices, open' })).toHaveAttribute('href', '/blobs/review/1');
    expect(screen.getByRole('link', { name: 'Pick the look, draft' })).toHaveAttribute('href', '/blobs/review/2');
    expect(screen.getByRole('link', { name: 'Pick the music, sent' })).toHaveAttribute('href', '/blobs/review/3');
    const thumb = screen.getByRole('link', { name: 'Pick the voices, open' }).querySelector('.review-row-thumb img');
    expect(thumb).toHaveAttribute('src', 'https://media.example.test/m1.png');
  });

  it('cuts a long title to a few words', () => {
    render(
      <MemoryRouter>
        <ReviewRows
          commands={[command({ title: 'Which of these two voices should the Blobs use for idle chatter?' })]}
          hrefOf={() => '/blobs/review/1'}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Which of these two voices…, open' })).toBeInTheDocument();
  });

  it('badges the generated asset represented by a row thumbnail', () => {
    render(
      <MemoryRouter>
        <ReviewRows
          commands={[
            command({
              options: [
                {
                  id: 'm1',
                  label: 'Generated mock',
                  media: { url: 'https://media.example.test/generated.png', width: 320, height: 320 },
                  aiGenerated: true,
                },
                { id: 'm2', label: 'Authored mock' },
              ],
            }),
          ]}
          hrefOf={() => '/blobs/review/1'}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByLabelText('AI-generated')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pick the voices, open' })).toBeVisible();
  });

  // An aiur clip may name its kind and carry no poster: its row shows the clip's first frame, never an image tag
  // pointing at an mp4 (a broken picture in the row). A link in the title never shows as text.
  it('shows a posterless clip as a clip and drops links from the title', () => {
    const clip = { url: 'https://media.example.test/roll.mp4', width: 64, height: 48, kind: 'video' as const };
    render(
      <MemoryRouter>
        <ReviewRows
          commands={[
            command({
              title: 'Pick the roll https://example.test/x',
              options: [
                { id: 'm1', label: 'Roll', media: clip },
                { id: 'm2', label: 'Flat', media: clip },
              ],
            }),
          ]}
          hrefOf={() => '/blobs/review/1'}
        />
      </MemoryRouter>,
    );
    const row = screen.getByRole('link', { name: 'Pick the roll, open' });
    expect(row.querySelector('.review-row-thumb video')).toHaveAttribute('src', 'https://media.example.test/roll.mp4');
    expect(row.querySelector('.review-row-thumb img')).toBeNull();
  });

  it('renders review videos muted, inline, autoplaying and looping', () => {
    const clip = { url: 'https://media.example.test/roll.mp4', width: 64, height: 48, kind: 'video' as const };
    render(
      <CommandOptions
        command={command({
          options: [
            { id: 'm1', label: 'Roll', media: clip },
            { id: 'm2', label: 'Other' },
          ],
        })}
        disabled={false}
        onAnswer={() => undefined}
      />,
    );
    const video = document.querySelector('video');
    expect(video).toHaveProperty('autoplay', false);
    expect(video).toHaveProperty('muted', true);
    expect(video).toHaveProperty('loop', true);
    expect(video).toHaveProperty('playsInline', true);
  });

  it('plays clips while visible, pauses them offscreen and cleans up the observer', () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    class ObserverStub {
      constructor(callback: IntersectionObserverCallback) {
        callbackRef = callback;
      }
    }
    let callbackRef: IntersectionObserverCallback | undefined;
    Object.assign(ObserverStub.prototype, { observe, disconnect });
    vi.stubGlobal('IntersectionObserver', ObserverStub);
    const clip = { url: 'https://media.example.test/roll.mp4', width: 64, height: 48, kind: 'video' as const };
    const { unmount } = render(
      <CommandOptions
        command={command({
          options: [
            { id: 'm1', label: 'Roll', media: clip },
            { id: 'm2', label: 'Other' },
          ],
        })}
        disabled={false}
        onAnswer={() => undefined}
      />,
    );
    const video = document.querySelector('video') as HTMLVideoElement;
    const play = vi.fn().mockResolvedValue(undefined);
    const pause = vi.fn();
    Object.defineProperties(video, { play: { value: play }, pause: { value: pause } });
    callbackRef!(
      [{ target: video, isIntersecting: true } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(play).toHaveBeenCalledOnce();
    callbackRef!(
      [{ target: video, isIntersecting: false } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(pause).toHaveBeenCalledOnce();
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(pause).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});

it('carries the another-round toggle and note with a text-only needs-work verdict', () => {
  const answer = vi.fn();
  render(
    <CommandOptions
      command={command({ options: [{ id: 'needs_work', label: 'Needs changes' }] })}
      disabled={false}
      onAnswer={answer}
    />,
  );
  const again = screen.getByRole('button', { name: 'Ask for another round' });
  expect(again).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByLabelText('Note (optional)').closest('.ogm-glass-note-field')).toContainElement(again);
  expect(screen.getByRole('button', { name: 'Needs changes' })).toHaveClass('ogm-choice-picture');
  fireEvent.click(again);
  expect(again).toHaveAttribute('aria-pressed', 'true');
  fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'More contrast' } });
  fireEvent.click(screen.getByRole('button', { name: 'Needs changes' }));
  expect(answer).toHaveBeenCalledWith('needs_work', {
    likes: ['needs_work'],
    dislikes: [],
    notes: 'More contrast',
    reReview: true,
  });
});

it('renders audio choices with a playable control outside the answer button', () => {
  const answer = vi.fn();
  render(
    <CommandOptions
      command={command({
        options: [
          {
            id: 'a',
            label: 'Voice A',
            media: { url: 'https://media.example.test/a.wav', kind: 'audio', width: 640, height: 360 },
          },
        ],
      })}
      disabled={false}
      onAnswer={answer}
    />,
  );
  const player = screen.getByLabelText('Voice A', { selector: 'audio' });
  expect(player).toHaveAttribute('controls');
  expect(player.closest('button')).toBeNull();
  expect(player.parentElement).toBe(screen.getByRole('button', { name: 'Voice A' }).parentElement);
  fireEvent.click(screen.getByRole('button', { name: 'Voice A' }));
  expect(answer).toHaveBeenCalledWith('a');
});

it('renders sounds attached to an image choice', () => {
  render(
    <CommandOptions
      command={command({
        options: [
          {
            id: 'a',
            label: 'Portrait',
            media: { url: 'https://media.example.test/a.png', width: 320, height: 320 },
            audio: { url: 'https://media.example.test/a.wav', width: 640, height: 360 },
            audioClips: [{ url: 'https://media.example.test/b.wav', width: 640, height: 360 }],
          },
        ],
      })}
      disabled={false}
      onAnswer={() => {}}
    />,
  );
  expect(screen.getByLabelText('Portrait audio', { selector: 'audio' })).toHaveAttribute('controls');
  expect(screen.getByLabelText('Portrait audio 1', { selector: 'audio' })).toHaveAttribute('controls');
});

it.each([false, true])('carries an approval note with re-review %s', (checked) => {
  const answer = vi.fn();
  render(
    <CommandOptions
      command={command({
        options: [
          { id: 'approved', label: 'Looks right' },
          { id: 'needs_work', label: 'Needs changes' },
        ],
      })}
      disabled={false}
      onAnswer={answer}
    />,
  );
  fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'Adjust the color' } });
  if (checked) fireEvent.click(screen.getByRole('button', { name: 'Ask for another round' }));
  fireEvent.click(screen.getByRole('button', { name: 'Looks right' }));
  expect(answer).toHaveBeenCalledWith('approved', {
    likes: ['approved'],
    dislikes: [],
    notes: 'Adjust the color',
    reReview: checked,
  });
});

it('carries a checked re-review even when an approval has no note', () => {
  const answer = vi.fn();
  render(
    <CommandOptions
      command={command({
        options: [
          { id: 'approved', label: 'Looks right' },
          { id: 'needs_work', label: 'Needs changes' },
        ],
      })}
      disabled={false}
      onAnswer={answer}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Ask for another round' }));
  fireEvent.click(screen.getByRole('button', { name: 'Looks right' }));
  expect(answer).toHaveBeenCalledWith('approved', { likes: ['approved'], dislikes: [], reReview: true });
});
