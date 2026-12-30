import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { EditorCategory } from '@ogm/contracts/browser';

import type { ArenaControls } from '../arena';
import { renderEditor, testCategories } from '../shell/shell.testing';
import Settings from '../slots/settings';
import TestPanel from '../slots/test';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
/* The saved layouts have their own tests and ask the server. */
vi.mock('../fights/SavedLayouts', () => ({
  LayoutName: () => null,
  LoadLayout: () => null,
  SavedLayouts: () => null,
  SaveLayout: () => null,
}));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const safe = { id: 'test.safe', label: "Can't die", widget: { kind: 'toggle' }, default: false };
const crowd = { id: 'test.crowd', label: 'Crowd', widget: { kind: 'count', min: 1, max: 9 }, default: 2 };
const placed = [{ id: 'a', enemy: 'brute', position: [1, 0, 1] }];

function gear(
  {
    declared = [safe],
    ...arena
  }: Partial<Omit<ArenaControls, 'tests' | 'layout'>> & { declared?: unknown[]; layout?: unknown } = {},
  options: Parameters<typeof renderEditor>[0] = {},
) {
  const tests = { declared, values: { 'test.safe': false, 'test.crowd': 2 }, set: vi.fn() };
  const calls = { clear: vi.fn(), reset: vi.fn(), close: vi.fn(), watch: () => () => undefined };
  const controls = { available: true, active: true, pending: 0, layout: placed, ...calls, tests, ...arena };
  const editor = renderEditor({ slots: { settings: Settings, test: TestPanel }, arena: controls as never, ...options });
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  return { ...editor, ...calls, tests };
}
const group = () => screen.queryByRole('region', { name: 'Only this test' });

it('shows what the build declares, and changes no setting with it', () => {
  const { tests, sessionStore } = gear({ declared: [safe, crowd] });
  const rows = within(group()!);
  expect(rows.getAllByRole('switch')).toHaveLength(1);
  fireEvent.click(rows.getByRole('switch', { name: "Can't die" }));
  expect(tests.set).toHaveBeenLastCalledWith('test.safe', true);
  fireEvent.change(rows.getByRole('slider', { name: 'Crowd' }), { target: { value: '5' } });
  expect(tests.set).toHaveBeenLastCalledWith('test.crowd', 5);
  expect(sessionStore.getState().submit).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Revert' })).toBeDisabled();
});

it('looks as before for a build without any', () => {
  gear({ declared: [] });
  expect(group()).toBeNull();
  expect(screen.getByRole('button', { name: 'Reset layout' })).toBeEnabled();
});

it('is not in the gear of a category where nothing fights', () => {
  const sound = { ...testCategories[1]!, settings: { controls: ['enemy.speed'] } };
  gear({}, { categories: [sound] });
  expect(group()).toBeNull();
});

it('opens a gear for a category that only tests cards and has no settings', () => {
  const foes = testCategories[0]!.subcategories[2]!;
  const duels: EditorCategory = { id: 'arena', label: 'Arena', icon: 'swords-crossed', subcategories: [foes] };
  gear({}, { categories: [duels] });
  expect(group()).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Clear all' }), 'nothing is placed there').toBeNull();
});

it('clears the arena, where something is placed', () => {
  const { clear } = gear();
  fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
  expect(clear).toHaveBeenCalledOnce();
  cleanup();
  gear({ layout: [] });
  expect(screen.getByRole('button', { name: 'Clear all' })).toBeDisabled();
});

it('has no Test for a build that cannot play it', () => {
  const foes = testCategories[0]!.subcategories[2]!;
  const duels: EditorCategory = { id: 'arena', label: 'Arena', icon: 'swords-crossed', subcategories: [foes] };
  for (const [names, works] of [
    [['live'], false],
    [['live', 'arena'], true],
  ] as const) {
    const frame = { state: () => ({}), supports: (name: string) => (names as readonly string[]).includes(name) };
    gear({}, { categories: [duels], frame: frame as never });
    fireEvent.click(screen.getByRole('button', { name: 'Enemies' }));
    const button = screen.getByRole('button', { name: 'Test' });
    if (works) expect(button).toBeEnabled();
    else expect(button).toBeDisabled();
    cleanup();
  }
});
