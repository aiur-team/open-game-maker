import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { EditorCategory } from '@ogm/contracts/browser';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api/client', async (actual) => ({ ...(await actual<object>()), api }));
vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

import { renderEditor, testCategories } from '../shell/shell.testing';
import type { ListedScene } from './scene-api';

const map: EditorCategory = {
  id: 'map',
  label: 'Map',
  icon: 'map-folded',
  subcategories: [{ id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Pool' } }],
} as EditorCategory;
const draft = (more: Partial<ListedScene> = {}): ListedScene => ({
  ...{ id: 'attic', rev: 1, author: 'agent:1208', ticket: '1208', updatedAt: '2026-12-22T10:00:00.000Z' },
  ...{ agents: {}, fields: {}, inPool: false, checked: true, ...more },
});

async function editor(scene: ListedScene, open?: string) {
  cleanup();
  api.mockImplementation(async (url: string) => (url.endsWith('/editor/scenes') ? { scenes: [scene] } : {}));
  renderEditor({ categories: [...testCategories, map], editorSearch: open === undefined ? '' : `scene=${open}` });
  await waitFor(() => expect(api).toHaveBeenCalledWith('/games/game/editor/scenes', expect.anything()));
  await new Promise((resolve) => setTimeout(resolve));
}
const tile = () => within(screen.getByRole('navigation', { name: 'Categories' })).getByRole('button', { name: 'Map' });

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('marks the category of an agent’s draft until it was opened, and again once the agent changed it', async () => {
  await editor(draft());
  await waitFor(() => expect(tile()).toHaveAccessibleDescription('A scene from an agent waits here'));
  expect(screen.getAllByText('A scene from an agent waits here')).toHaveLength(1);

  await editor(draft(), 'attic');
  await waitFor(() => expect(localStorage.getItem('ogm.looked-at.game')).toContain('scene:attic'));
  expect(tile()).not.toHaveAccessibleDescription();

  await editor(draft());
  expect(tile()).not.toHaveAccessibleDescription();
  await editor(draft({ rev: 2 }));
  await waitFor(() => expect(tile()).toHaveAccessibleDescription('A scene from an agent waits here'));
});

it('marks a draft whose scene the address still names while another category is open', async () => {
  let answer!: (list: { scenes: ListedScene[] }) => void;
  api.mockImplementation((url: string) =>
    url.endsWith('/editor/scenes') ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({}),
  );
  renderEditor({ categories: [...testCategories, map], editorSearch: 'scene=attic' });
  await waitFor(() => expect(answer).toBeDefined());
  fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
  await act(async () => answer({ scenes: [draft()] }));
  await waitFor(() => expect(tile()).toHaveAccessibleDescription('A scene from an agent waits here'));
});

it.each([
  ['a scene already in the pool', draft({ inPool: true })],
  ['a draft of a person', draft({ author: 'kevin' })],
])('leaves %s unmarked', async (_, scene) => {
  await editor(scene);
  expect(tile()).not.toHaveAccessibleDescription();
});
