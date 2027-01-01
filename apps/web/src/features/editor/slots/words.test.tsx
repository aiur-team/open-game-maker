import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ControlDecl, EditorCategory, EditorLine } from '@ogm/contracts/browser';
import type { ChangedLines } from '@ogm/design-log/browser';

import type { GameFrameController } from '../frame';
import { renderEditor } from '../shell/shell.testing';
import { panelSlot } from '../shell/uses-shell';
import Words from './words';

const controls = [
  {
    id: 'words.lines',
    label: 'Lines',
    scope: 'global',
    path: '/globals/lines',
    widget: { kind: 'lines', maxLength: 40 },
    default: {},
  },
] as unknown as ControlDecl[];
const category = (label: string): EditorCategory => ({
  id: 'text',
  label: 'Story',
  icon: 'sliders',
  subcategories: [{ id: 'words', label, kind: 'controls', controls: ['words.lines'] }],
});
const people: EditorLine[] = [
  { id: 'kit.1', text: 'Fresh bread, {name}!', speaker: 'Kit', shown: true, voiced: true },
  { id: 'kit.2', text: 'Come back soon.', speaker: 'Kit' },
  { id: 'ari.1', text: 'The bridge is out.', speaker: 'Ari' },
];
const hints: EditorLine[] = [
  { id: 'hint.1', text: 'Clear {count} rows.' },
  { id: 'hint.2', text: 'Well done.' },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open(lines: EditorLine[] = people, saved: ChangedLines = {}, label = 'Words') {
  const doc = { schemaVersion: 1, globals: { 'words.lines': saved }, entities: {} };
  const frame = {
    supports: (name: string) => name === 'lines',
    lines: vi.fn(async (ids?: readonly string[]) => lines.filter(({ id }) => !ids || ids.includes(id))),
    applyDesign: vi.fn(),
    state: () => ({}),
  };
  const view = renderEditor({
    categories: [category(label)],
    slots: { words: Words },
    session: { doc },
    defaults: { schemaVersion: 1, globals: {}, entities: {} },
    manifest: { controls } as never,
    frame: frame as unknown as GameFrameController,
    onPanelRevert: vi.fn(),
  });
  await waitFor(() => expect(view.container.querySelectorAll('.one')).toHaveLength(lines.length));
  const kept = () =>
    vi.mocked(view.shell.onCommand).mock.calls.map(([command]) => (command as { value?: unknown }).value);
  const shown = () => frame.applyDesign.mock.calls.at(-1)?.[1].globals['words.lines'] as unknown;
  return { ...view, frame, kept, shown };
}
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /^(Kit|Ari|Line)$/ });
const write = (value: string) => fireEvent.change(field(), { target: { value } });
const line = (name: RegExp) => screen.getByRole('button', { name });

it('draws the chip that holds a `lines` control', () => {
  const [chip] = category('Hints').subcategories;
  expect(panelSlot(chip as never, controls)).toBe('words');
});

it('shows each letter in the game and saves once, when the line is left', async () => {
  const { kept, shown } = await open();
  fireEvent.click(line(/Come back/));
  expect(field()).toHaveFocus();
  write('Come back tom');
  write('Come back tomorrow. ');
  await waitFor(() => expect(shown()).toEqual({ 'kit.2': { text: 'Come back tomorrow.', speaker: 'Kit' } }));
  expect(kept()).toEqual([]);
  fireEvent.blur(field());
  expect(kept()).toEqual([{ 'kit.2': { text: 'Come back tomorrow.', speaker: 'Kit' } }]);
});

/* The whole object is written each time. */
it('keeps the lines that were changed before', async () => {
  const { kept } = await open(people, { 'kit.1': 'Warm rolls!' });
  fireEvent.click(line(/The bridge/));
  write('The bridge is back.');
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(kept()).toEqual([{ 'kit.1': 'Warm rolls!', 'ari.1': { text: 'The bridge is back.', speaker: 'Ari' } }]);
  /* By the keys it goes on from there. */
  expect(screen.queryByRole('textbox', { name: 'Line' })).toBeNull();
  expect(document.activeElement).toHaveTextContent('The bridge');
});

it('gives an emptied line back to the game', async () => {
  const { kept } = await open(people, { 'kit.1': 'Warm rolls!', 'ari.1': 'Mine.' });
  fireEvent.click(line(/Mine/));
  write('   ');
  fireEvent.blur(field());
  expect(kept()).toEqual([{ 'kit.1': 'Warm rolls!' }]);
});

it('resets one line, and with the last one the whole setting', async () => {
  const both = await open(people, { 'kit.1': 'Warm rolls!', 'ari.1': 'Mine.' });
  const reset = () => screen.getAllByRole('button', { name: 'Reset this line' });
  expect(reset()).toHaveLength(2);
  /* As in every panel. */
  expect(screen.getByRole('button', { name: 'Revert' })).toBeEnabled();
  fireEvent.click(reset()[0]!);
  expect(both.kept()).toEqual([{ 'ari.1': 'Mine.' }]);
  cleanup();
  const one = await open(people, { 'ari.1': 'Mine.' });
  fireEvent.click(reset()[0]!);
  expect(one.kept()).toEqual([]);
  expect(one.shell.onPanelRevert).toHaveBeenCalledOnce();
});

it('puts pasted text on one line, stops at the limit and says so', async () => {
  await open();
  fireEvent.click(line(/Come back/));
  write('One\r\ntwo');
  expect(field()).toHaveValue('One two');
  write('x'.repeat(50));
  expect(field().value).toHaveLength(40);
  expect(screen.getByLabelText('0 letters left')).toBeVisible();
});

/* Text by one person runs on another's device. */
it('shows markup as it was typed', async () => {
  await open(people, { 'kit.2': '<b>Hi</b>' });
  expect(line(/<b>Hi<\/b>/)).toBeVisible();
});

it('puts back what the game fills in', async () => {
  const { shown } = await open([{ ...people[0]!, text: 'Warm rolls!', own: people[0]!.text }], {
    'kit.1': 'Warm rolls!',
  });
  fireEvent.click(line(/Warm rolls/));
  field().setSelectionRange(10, 10);
  fireEvent.click(screen.getByRole('button', { name: 'Put {name} in' }));
  expect(field()).toHaveValue('Warm rolls{name}!');
  expect(field().selectionStart).toBe(16);
  await waitFor(() => expect(shown()).toEqual({ 'kit.1': { text: 'Warm rolls{name}!', speaker: 'Kit' } }));
});

it('says that the recording has the old words', async () => {
  await open(people, { 'kit.1': 'Warm rolls!' });
  expect(screen.getByRole('img', { name: 'The recording says the old words' })).toBeVisible();
});

it('narrows by who speaks and opens their first line without the keyboard', async () => {
  await open();
  fireEvent.click(within(screen.getByRole('group', { name: 'Who speaks' })).getByRole('button', { name: 'Kit' }));
  expect(screen.queryByText('The bridge is out.')).toBeNull();
  expect(field()).toHaveValue('Fresh bread, {name}!');
  expect(field()).not.toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Kit', pressed: true }));
  expect(line(/The bridge/)).toBeVisible();
});

/* The second kind of game: no change in the panel, only other declarations. */
it('lists the hints of a puzzle, which nobody says', async () => {
  const { kept } = await open(hints, {}, 'Hints');
  expect(screen.queryByRole('group', { name: 'Who speaks' })).toBeNull();
  fireEvent.click(line(/Clear/));
  write('Clear {count} lines.');
  fireEvent.blur(field());
  expect(kept()).toEqual([{ 'hint.1': 'Clear {count} lines.' }]);
});

it('says when nothing has those words', async () => {
  await open();
  fireEvent.change(screen.getByRole('textbox', { name: 'Find a line' }), { target: { value: 'dragon' } });
  expect(screen.getByText('Nothing found')).toBeVisible();
});

describe('the keyboard of the device', () => {
  const view = Object.assign(new EventTarget(), { height: 768, offsetTop: 0, scale: 1 });
  const covers = (px: number) =>
    act(() => {
      view.height = window.innerHeight - px;
      view.dispatchEvent(new Event('resize'));
    });

  it('leaves room for it while a line is written, and only then', async () => {
    vi.stubGlobal('visualViewport', view);
    await open();
    const shell = document.querySelector('.ogm-board.ev')!;
    covers(300);
    expect(shell).not.toHaveAttribute('data-keyboard');
    fireEvent.click(line(/Come back/));
    covers(300);
    expect(shell).toHaveAttribute('data-keyboard');
    expect(shell).toHaveStyle({ '--keyboard': '300px' });
    /* A browser's own bar is no keyboard. */
    covers(60);
    expect(shell).not.toHaveAttribute('data-keyboard');
    covers(300);
    fireEvent.blur(field());
    expect(shell).not.toHaveAttribute('data-keyboard');
  });
});
