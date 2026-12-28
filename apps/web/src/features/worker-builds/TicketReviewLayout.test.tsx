import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiurComposer } from '../build-chat/AiurComposer';
import { decodeReply } from './ticket-reply';
import {
  ReviewLayoutContext,
  TicketComposerDock,
  useTicketReviewLayout,
  type TicketReviewLayout,
} from './TicketReviewLayout';

vi.mock('../build-chat/AiurComposer', () => ({ AiurComposer: vi.fn(() => null) }));

const quote = { key: 'review:doors', text: 'Do these doors fit?' };

function renderDock(composer: ComponentProps<typeof AiurComposer>) {
  function Dock() {
    const layout = useTicketReviewLayout('chat', () => {}, undefined, quote);
    return (
      <ReviewLayoutContext.Provider value={layout}>
        <TicketComposerDock composer={composer} asking={false} />
      </ReviewLayoutContext.Provider>
    );
  }
  render(<Dock />);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('keeps a failed reply, then forwards the postText receipt on retry', async () => {
  const receipt = { id: 'sent' };
  const postText = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(receipt);
  renderDock({ jobId: 'ticket', postText });
  const props = vi.mocked(AiurComposer).mock.lastCall![0];
  expect(props.submitDraft).toBeUndefined();
  await act(async () => {
    await expect(props.postText!('ticket', 'Yes', ['image'])).rejects.toThrow('Offline');
  });
  expect(screen.getByRole('button', { name: 'Cancel reply' })).toBeVisible();
  await act(async () => {
    await expect(props.postText!('ticket', 'Yes', ['image'])).resolves.toBe(receipt);
  });
  expect(decodeReply(postText.mock.lastCall![1])).toEqual({ quote, text: 'Yes' });
  expect(postText.mock.lastCall![2]).toEqual(['image']);
  expect(screen.queryByRole('button', { name: 'Cancel reply' })).toBeNull();
});

it('encodes a submitDraft reply and preserves the original draft and attachments', async () => {
  const submitDraft = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(undefined);
  const attachments = [{ name: 'door.png', file: new File(['image'], 'door.png') }];
  renderDock({ jobId: 'ticket', submitDraft });
  const props = vi.mocked(AiurComposer).mock.lastCall![0];
  expect(props.postText).toBeUndefined();
  await act(async () => {
    await expect(props.submitDraft!('Asset IDs: door\nYes', attachments, ' Yes ')).rejects.toThrow('Offline');
  });
  expect(screen.getByRole('button', { name: 'Cancel reply' })).toBeVisible();
  await act(async () => {
    await props.submitDraft!('Asset IDs: door\nYes', attachments, ' Yes ');
  });
  expect(decodeReply(submitDraft.mock.lastCall![0])).toEqual({ quote, text: 'Asset IDs: door\nYes' });
  expect(submitDraft.mock.lastCall!.slice(1)).toEqual([attachments, ' Yes ']);
  expect(screen.queryByRole('button', { name: 'Cancel reply' })).toBeNull();
});

// A reply can also be the first words of a new build. The build's worker sees only its request, so the quote goes there.
it('quotes the message once in the build a reply starts', async () => {
  const startJob = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce('j_new');
  const postText = vi.fn().mockResolvedValue({ id: 'files' });
  renderDock({ jobId: 'ticket', postText, startJob });
  const props = vi.mocked(AiurComposer).mock.lastCall![0];
  // Refused: nothing was sent, so the reply stays to be tried again.
  await act(async () => {
    await expect(props.startJob!('Taller', [])).resolves.toBeUndefined();
  });
  expect(screen.getByRole('button', { name: 'Cancel reply' })).toBeVisible();
  await act(async () => {
    await expect(props.startJob!('Taller', [])).resolves.toBe('j_new');
  });
  expect(decodeReply(startJob.mock.lastCall![0])).toEqual({ quote, text: 'Taller' });
  expect(screen.queryByRole('button', { name: 'Cancel reply' })).toBeNull();
  // Files follow the request as a message of their own, with no words to quote again.
  await act(async () => {
    await props.postText!('j_new', '', ['image']);
  });
  expect(postText).toHaveBeenCalledWith('j_new', '', ['image']);
});

// Its request is then posted to that build as a message, which can still fail.
it('keeps the quote for the retry when a reply joins a running build', async () => {
  const startJob = vi.fn().mockResolvedValue('j_running');
  const postText = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ id: 'sent' });
  renderDock({ jobId: 'ticket', postText, startJob, wasAdmissionReused: () => true });
  // The composer on screen now, as a retry finds it.
  const bar = () => vi.mocked(AiurComposer).mock.lastCall![0];
  await act(async () => {
    await expect(bar().startJob!('Taller', [])).resolves.toBe('j_running');
  });
  await act(async () => {
    await expect(bar().postText!('j_running', 'Taller')).rejects.toThrow('Offline');
  });
  expect(screen.getByRole('button', { name: 'Cancel reply' })).toBeVisible();
  await act(async () => {
    await bar().postText!('j_running', 'Taller');
  });
  expect(decodeReply(postText.mock.lastCall![1])).toEqual({ quote, text: 'Taller' });
  expect(screen.queryByRole('button', { name: 'Cancel reply' })).toBeNull();
});

describe('a request that arrives', () => {
  type Bar = { value?: string; attachments?: object[]; recording?: true; liveCall?: true; asking?: boolean };
  /** The dock over a message bar in the given state. */
  function openDock({ value = '', attachments = [], recording, liveCall, asking = false }: Bar) {
    const bar = Object.assign(document.createElement('div'), { value, attachments });
    bar.toggleAttribute('data-recording', Boolean(recording));
    bar.toggleAttribute('data-live-call', Boolean(liveCall));
    const draftRef = { current: bar } as unknown as ComponentProps<typeof AiurComposer>['draftRef'];
    let layout!: TicketReviewLayout;
    function Dock() {
      layout = useTicketReviewLayout('chat', () => {});
      return (
        <ReviewLayoutContext.Provider value={layout}>
          <TicketComposerDock composer={{ jobId: 'ticket', postText: vi.fn(), draftRef }} asking={asking} />
        </ReviewLayoutContext.Provider>
      );
    }
    render(<Dock />);
    return { bar, folded: () => layout.collapsed, arrive: (count: number) => act(() => layout.setRequestCount(count)) };
  }

  // An open request folds over the message bar, which hangs up a call and stops dictation.
  it.each<[string, Bar]>([
    ['a half-written message', { value: 'Half-written' }],
    ['files waiting to be sent', { attachments: [{ name: 'door.png' }] }],
    ['dictation', { recording: true }],
    ['a call', { liveCall: true }],
    ['a sign-in to confirm', { asking: true }],
  ])('stays folded over %s', (_name, bar) => {
    const dock = openDock(bar);
    dock.arrive(1);
    expect(dock.folded()).toBe(true);
  });

  it('opens over an idle message bar', () => {
    const dock = openDock({});
    dock.arrive(1);
    expect(dock.folded()).toBe(false);
  });

  it('leaves the request being answered open when another arrives behind it', () => {
    const dock = openDock({});
    dock.arrive(1);
    dock.bar.value = 'Kept underneath';
    dock.arrive(2);
    expect(dock.folded()).toBe(false);
  });
});

it('moves an expanded past request from the ticket list to the chat', () => {
  const { result } = renderHook(() => useTicketReviewLayout('ticket', () => {}));
  act(() => result.current.setExpandedList(quote.key));
  act(() => result.current.showInChat(quote.key));
  expect(result.current.expandedList).toBeUndefined();
  expect(result.current.expandedPast).toBe(quote.key);
  expect(result.current.collapsed).toBe(true);
});

it('cancels an unresolved history jump when sending returns to the latest message', () => {
  const { result } = renderHook(() => useTicketReviewLayout('chat', () => {}));
  act(() => result.current.showInChat(quote.key));
  expect(result.current.jump).toBe(quote.key);
  act(() => result.current.followLatest());
  expect(result.current.jump).toBeUndefined();
  expect(result.current.latestRequest).toBe(1);
});
