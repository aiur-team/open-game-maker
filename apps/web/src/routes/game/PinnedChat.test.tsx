import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { AiurComposer } from '../../features/build-chat/AiurComposer';
import { composerControls, enterComposerText } from '../../features/build-chat/composer.testing';
import { setEditorSize } from '../../features/editor/shell/shell.testing';
import { usePanelNavigation } from '../../features/editor/panel-navigation';
import { EditWorkspace, GameEditWorkspace } from './EditWorkspace';

/* What the workspace asks the conversation to call its message field. */
const placeholder = vi.hoisted(() => vi.fn());
vi.mock('./EditConversation', () => ({
  EditConversation: (props: { placeholder?: string }) => {
    placeholder(props.placeholder);
    return <textarea aria-label="Message" />;
  },
}));

let observed: (() => void)[] = [];
beforeEach(() => {
  observed = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(notify: () => void) {
        observed.push(notify);
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const Queries = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const shell = <div className="ogm-board cat ev">Navs</div>;
const chat = (submitDraft = vi.fn(() => Promise.resolve())) => (
  <AiurComposer jobId="edit" placeholder="Ask for a change" submitDraft={submitDraft} />
);
const sheet = () => document.getElementById('edit-chat')!;

it('pins the message bar under the shell and opens the conversation from its text field', () => {
  const { container } = render(<EditWorkspace shell game={<div />} editor={shell} chat={chat()} />);
  expect(screen.getByText('Navs').parentElement).toHaveClass('edit-workspace');
  expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
  expect(sheet()).toBeVisible();
  expect(sheet()).toHaveClass('library-composer');

  const composer = container.querySelector('aiur-composer');
  enterComposerText('Make the goblins faster', container);
  fireEvent.click(composerControls(container).input);
  expect(sheet()).not.toHaveClass('library-composer');
  expect(screen.getByText('Navs')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Minimise' }));
  expect(sheet()).toHaveClass('library-composer');
  /* One field throughout, so the draft, the attachments and a running dictation stay. */
  expect(container.querySelector('aiur-composer')).toBe(composer);
  expect(composerControls(container).input).toHaveValue('Make the goblins faster');
});

/* The creator, 2027-01-02 (#5150): "only on send should it animate a smooth transition to the right". */
it('opens on a computer only once a message is sent, slides to the right, and its X takes it back', () => {
  setEditorSize('desktop');
  const slides: Keyframe[][] = [];
  const animate = vi.fn((frames: Keyframe[]) => (slides.push(frames), { cancel: vi.fn() }));
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  const workspace = (lastSent: number) => (
    <EditWorkspace shell game={<div />} editor={shell} chat={chat()} lastSent={lastSent} />
  );
  const { container, rerender } = render(workspace(0));
  const composer = container.querySelector('aiur-composer');
  fireEvent.click(composerControls(container).input);
  expect(sheet()).toHaveClass('library-composer');
  expect(animate).not.toHaveBeenCalled();

  rerender(workspace(1));
  expect(sheet()).not.toHaveClass('library-composer');
  expect(slides).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Minimise' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close the chat' }));
  expect(sheet()).toHaveClass('library-composer');
  expect(slides).toHaveLength(2);
  expect(container.querySelector('aiur-composer')).toBe(composer);
  /* Play has no panel chat; back from it, the chat is still closed. */
  rerender(<EditWorkspace shell game={<div />} editor={shell} chat={chat()} lastSent={1} panelChat={false} />);
  rerender(workspace(1));
  expect(sheet()).toHaveClass('library-composer');
  /* Another message opens it again. */
  rerender(workspace(2));
  expect(sheet()).not.toHaveClass('library-composer');
});

/* A reply's button that opens a setting (#4461). */
it('on a computer stays beside what it points at, or makes way until a click on the message', () => {
  const Show = () => {
    const { makeWay } = usePanelNavigation();
    return <button onClick={makeWay}>Shield window</button>;
  };
  const at = (width: number) =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: width >= Number(/min-width: (\d+)px/u.exec(query)?.[1] ?? Infinity),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  at(1440);
  const { container } = render(
    <EditWorkspace shell panelChat game={<div />} editor={<Show />} chat={chat()} lastSent={1} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Shield window' }));
  expect(sheet()).not.toHaveClass('library-composer');

  at(1100);
  fireEvent.click(screen.getByRole('button', { name: 'Shield window' }));
  expect(sheet()).toHaveClass('library-composer');
  fireEvent.click(composerControls(container).input);
  expect(sheet()).not.toHaveClass('library-composer');

  /* Closed with its X it stays closed. */
  fireEvent.click(screen.getByRole('button', { name: 'Close the chat' }));
  fireEvent.click(composerControls(container).input);
  expect(sheet()).toHaveClass('library-composer');
});

it('leaves the conversation folded for a dialog over the page that hangs in the bar', () => {
  const dialog = createPortal(<textarea aria-label="Note" />, document.body);
  render(<EditWorkspace shell game={<div />} editor={shell} chat={dialog} />);
  fireEvent.click(screen.getByRole('textbox', { name: 'Note' }));
  expect(sheet()).toHaveClass('library-composer');
});

it('leaves the conversation folded for the bar’s own buttons', () => {
  const { container } = render(<EditWorkspace shell game={<div />} editor={shell} chat={chat()} />);
  fireEvent.click(container.querySelector('aiur-composer')!.shadowRoot!.querySelector('[part="mic"]')!);
  expect(sheet()).toHaveClass('library-composer');
});

it('tells the navs the bar’s real height, so they sit above a long draft or an error', () => {
  const { container } = render(<EditWorkspace shell game={<div />} editor={shell} chat={chat()} />);
  vi.spyOn(sheet(), 'offsetHeight', 'get').mockReturnValue(96);
  observed.forEach((notify) => notify());
  expect(container.querySelector<HTMLElement>('.edit-workspace')!.style.getPropertyValue('--edit-chat-height')).toBe(
    '96px',
  );
});

it('keeps the bar, switched off, where agent edits are not available', async () => {
  const reason = 'Agent edits are only available on the main version.';
  const conversation = { gameId: 'game', branchId: 'side', title: 'Game', onAdmitted: vi.fn(), reading: 'inline' };
  const workspace = (shown: boolean) => (
    <GameEditWorkspace
      editing
      shell={shown}
      game={<div />}
      editor={shell}
      chatDisabledReason={reason}
      conversation={conversation as never}
    />
  );
  const { container, rerender } = render(workspace(true));
  await waitFor(() => expect(composerControls(container).input).toBeDisabled());
  expect((container.querySelector('aiur-composer') as ComposerElement).getAttribute('placeholder')).toBe(reason);
  fireEvent.click(composerControls(container).input);
  expect(sheet()).toHaveClass('library-composer');
  /* The v1 editor has its own switched-off chat bubble. */
  rerender(workspace(false));
  expect(container.querySelector('aiur-composer')).toBeNull();
});

/* Conversation.dc.html */
it.each([
  ['the private conversation', '1', 'Goblin CellarPrivate chat · Main'],
  ['a request that is no task yet', '0', 'Goblin Cellar'],
])('names the game over its own chat: %s', (_, flag, head) => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', flag);
  const conversation = { gameId: 'game', branchId: 'main', title: 'Goblin Cellar', onAdmitted: vi.fn() };
  render(<GameEditWorkspace editing shell game={<div />} editor={shell} conversation={conversation as never} />, {
    wrapper: Queries,
  });
  expect(within(sheet()).queryByRole('heading')).toBeNull();
  fireEvent.click(screen.getByRole('textbox', { name: 'Message' }));
  expect(within(sheet()).getByRole('heading', { name: 'Goblin Cellar' })).toBeVisible();
  expect(sheet().querySelector('.chat-head')).toHaveTextContent(head);
});

it('words the shell’s bar as the boards do', () => {
  const conversation = { gameId: 'game', branchId: 'main', title: 'Game', onAdmitted: vi.fn(), reading: 'inline' };
  render(<GameEditWorkspace editing shell game={<div />} editor={shell} conversation={conversation as never} />, {
    wrapper: Queries,
  });
  expect(placeholder).toHaveBeenLastCalledWith('Ask for a change');
});

it.each([
  ['a task’s chat, which has a header of its own', '0', false],
  ['the private conversation, which has none', '1', true],
])('leaves no open chat without a way back: %s', (_, flag, minimises) => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', flag);
  const conversation = {
    ...{ gameId: 'game', branchId: 'main', title: 'Game', onAdmitted: vi.fn(), reading: 'inline' },
    job: { aiurIssueNumber: 57 },
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GameEditWorkspace editing shell game={<div />} editor={shell} conversation={conversation as never} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('textbox', { name: 'Message' }));
  expect(sheet().classList.contains('ticket-chat')).toBe(!minimises);
  expect(screen.queryAllByRole('button', { name: 'Minimise' })).toHaveLength(minimises ? 1 : 0);
});

it('folds the open conversation back to the bar on Escape, unless a nearer layer takes the key', () => {
  const { container } = render(<EditWorkspace shell game={<div />} editor={shell} chat={chat()} />);
  const composer = container.querySelector('aiur-composer')!;
  fireEvent.click(composerControls(container).input);
  expect(sheet()).not.toHaveClass('library-composer');

  /* A dialog or dictation inside the chat that used the key keeps the conversation open. */
  const nearer = (event: Event) => event.preventDefault();
  composer.addEventListener('keydown', nearer);
  fireEvent.keyDown(composer, { key: 'Escape' });
  expect(sheet()).not.toHaveClass('library-composer');
  composer.removeEventListener('keydown', nearer);
  /* The message bar ends a dictation with it before the key gets any further. */
  composer.setAttribute('data-recording', '');
  composer.addEventListener('keydown', () => composer.removeAttribute('data-recording'), { once: true });
  fireEvent.keyDown(composer, { key: 'Escape' });
  expect(sheet()).not.toHaveClass('library-composer');

  fireEvent.keyDown(composer, { key: 'Escape' });
  expect(sheet()).toHaveClass('library-composer');

  /* From the Minimise orb, which goes with the conversation, the focus lands in the message bar. */
  fireEvent.click(composerControls(container).input);
  const minimise = screen.getByRole('button', { name: 'Minimise' });
  minimise.focus();
  fireEvent.keyDown(minimise, { key: 'Escape' });
  expect(sheet()).toHaveClass('library-composer');
  expect(document.activeElement).toBe(composer);
});
