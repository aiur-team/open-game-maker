import { act, fireEvent, screen } from '@testing-library/react';
import { vi } from 'vitest';

import type { ControlDecl, DesignDoc, EditorCommand } from '@ogm/contracts/browser';

import type { GameFrameController } from '../frame';
import { renderEditor } from '../shell/shell.testing';
import Settings from '../slots/settings';
import { createIntent } from '../transactions';

export const declare = (id: string, label: string, widget: unknown, value: unknown, extra = {}) =>
  ({ id, label, scope: 'global', path: `/globals/${id}`, widget, default: value, ...extra }) as unknown as ControlDecl;

/** The editor with the settings of a game open. A change is in the design at once. */
export function open(
  controls: ControlDecl[],
  globals: Record<string, unknown> = {},
  more: object = {},
  list: object = {},
) {
  const applyDesign = vi.fn();
  const defaults = { schemaVersion: 1, globals: {}, entities: {} } as never;
  const take = (commands: readonly EditorCommand[], baseValues = {}) => {
    const now = editor.sessionStore.getState();
    const { doc } = createIntent(now.doc, commands, 'Changed', { baseValues });
    act(() => editor.sessionStore.setState({ doc, headRev: now.headRev + 1 }));
    editor.update();
  };
  const onCommands = vi.fn((commands: readonly EditorCommand[], label: string) => {
    void label;
    take(commands);
  });
  const doc = () => editor.sessionStore.getState().doc;
  const editor = renderEditor({
    categories: [
      {
        ...{ id: 'rules', label: 'Rules', icon: 'dice' },
        subcategories: [{ id: 'none', label: 'None', kind: 'controls', controls: [] }],
        settings: { controls: controls.map(({ id }) => id), ...list },
      },
    ] as never,
    manifest: { controls } as never,
    slots: { settings: Settings },
    session: { doc: { schemaVersion: 1, globals, entities: {} } as never },
    defaults,
    frame: { applyDesign, state: () => ({}) } as unknown as GameFrameController,
    onCommands: (make: (now: DesignDoc) => readonly EditorCommand[], label: string) => onCommands(make(doc()), label),
    ...more,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  return { ...editor, applyDesign, onCommands, take };
}
export const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name });
export const move = (name: string, value: number) =>
  fireEvent.change(slider(name), { target: { value: String(value) } });
