import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { ControllerLayout, EditorCategory, EditorCommand, GameManifest } from '@ogm/contracts/browser';

import { renderEditor, testCategories, testControls } from '../shell/shell.testing';
import Settings from '../slots/settings';
import { createIntent } from '../transactions';

const inputs: GameManifest['inputs'] = {
  actions: { move: 'stick', block: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'move',
      buttons: [{ action: 'block', icon: 'block', label: 'Block', behavior: 'hold' }],
    },
  },
};
const plain: EditorCategory = {
  id: 'plain',
  label: 'Plain',
  icon: 'sliders',
  subcategories: [{ id: 'run', label: 'Run', kind: 'controls', controls: [] }],
};
const withGear: EditorCategory = { ...plain, settings: { controls: [] } };

function openEditor({
  categories = [withGear],
  given = inputs,
  session = {},
}: {
  categories?: EditorCategory[];
  given?: GameManifest['inputs'];
  session?: object;
} = {}) {
  const onCommand = vi.fn((command: EditorCommand) => {
    const now = editor.sessionStore.getState();
    editor.sessionStore.setState({ doc: createIntent(now.doc, [command], 'Changed').doc });
  });
  const onPanelSave = vi.fn();
  const editor = renderEditor({
    categories,
    manifest: { title: 'Castle', controls: testControls, inputs: given } as never,
    slots: { settings: Settings },
    session: { doc: { schemaVersion: 1, globals: {}, entities: {} } as never, ...session },
    defaults: { schemaVersion: 1, globals: {}, entities: {} } as never,
    onCommand,
    onPanelSave,
  });
  return { ...editor, onCommand, onPanelSave };
}
const gear = () => screen.queryByRole('button', { name: 'Settings' });
const canvas = () => screen.queryByRole('application', { name: /^Controller preview/u });

afterEach(() => void vi.unstubAllGlobals());

it('sets every player’s controls with the player’s own designer, and saves them like any setting', () => {
  const { onCommand, onPanelSave, update } = openEditor();
  fireEvent.click(gear()!);
  const save = screen.getByRole('button', { name: 'Save as default' });
  expect(save).toBeDisabled();

  const placed = screen.getByRole('group', { name: 'Placed controls' });
  fireEvent.click(within(placed).getByText('Block'));
  fireEvent.click(screen.getByRole('button', { name: /remove/iu }));
  /* The canvas saves from an effect, where the editor's own session draws again by itself. */
  update();

  const [command] = onCommand.mock.lastCall!;
  expect(command).toMatchObject({ op: 'set', control: 'host.controller', targets: 'global' });
  expect((command as { value: ControllerLayout }).value.set).toMatchObject({ stick: 'move', buttons: [] });
  fireEvent.click(save);
  expect(onPanelSave).toHaveBeenCalledOnce();

  /* Back to the controls the game declares, also where the build already has a saved layout. */
  fireEvent.change(screen.getByRole('combobox', { name: 'Edit' }), { target: { value: 'copy:game' } });
  update();
  expect(onCommand.mock.lastCall![0]).toMatchObject({ control: 'host.controller', value: null });
  expect(screen.getByRole('button', { name: 'Save as default' })).toBeDisabled();
});

it('has it in one place: the first category with settings', () => {
  openEditor({ categories: [plain, ...testCategories] });
  expect(gear()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
  fireEvent.click(gear()!);
  expect(canvas()).not.toBeNull();
});

it.each([
  ['the game is read-only', { session: { readOnly: true } }],
  ['nothing would be kept', { session: { ephemeral: true } }],
  [
    'the game draws on the whole screen',
    { given: { actions: {}, controls: { gameplay: { kind: 'pointer' } } } as unknown as GameManifest['inputs'] },
  ],
])('leaves it out when %s', (_, given) => {
  openEditor(given);
  fireEvent.click(gear()!);
  expect(canvas()).toBeNull();
});
