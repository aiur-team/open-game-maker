import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { createStore } from 'zustand/vanilla';

import type { ControlDecl, EditorCategory, GameManifest } from '@ogm/contracts/browser';

import type { EditorSessionState } from '../session';
import { EditorShell } from './EditorShell';
import type { EditorSize } from './size';

/** A game with every kind of subcategory: cards, a group, a test, scenes, settings and music. */
export const testCategories: EditorCategory[] = [
  {
    id: 'arena',
    label: 'Arena',
    icon: 'swords-crossed',
    canvas: 'arena',
    subcategories: [
      { id: 'monsters', label: 'Monsters', icon: 'monster', kind: 'assets', items: [{ id: 'brute', label: 'Brute' }] },
      {
        id: 'environment',
        label: 'Environment',
        icon: 'bricks',
        kind: 'group',
        subcategories: [
          { id: 'walls', label: 'Walls', kind: 'assets', items: [{ id: 'wall', label: 'Wall' }] },
          { id: 'dressing', label: 'Set dressing', kind: 'assets', items: [{ id: 'barrel', label: 'Barrel' }] },
        ],
      },
      { id: 'foes', label: 'Enemies', kind: 'test', items: [{ id: 'chief', label: 'Chief' }] },
    ],
    settings: { controls: ['enemy.speed'] },
  },
  {
    id: 'sound',
    label: 'Sound',
    icon: 'music-note',
    subcategories: [
      { id: 'music', label: 'Music', kind: 'controls', controls: ['world.music'] },
      { id: 'mix', label: 'Mix', kind: 'controls', controls: ['enemy.speed'] },
    ],
  },
];

/** The game's own controls those categories name. */
export const testControls = [
  {
    id: 'enemy.speed',
    label: 'Enemy speed',
    scope: 'global',
    path: '/globals/enemy.speed',
    widget: { kind: 'slider', min: 0, max: 10 },
    default: 1,
  },
  {
    id: 'world.music',
    label: 'Music',
    scope: 'global',
    path: '/globals/world.music',
    widget: { kind: 'asset', assetKind: 'music' },
    default: { id: 'original' },
  },
] as unknown as ControlDecl[];

/** Media queries as a screen of that size answers them. */
export function setEditorSize(size: EditorSize) {
  const matching = { portrait: '', landscape: '(orientation: landscape)', desktop: '(min-width: 1024px)' }[size];
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === matching,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

type ShellProps = ComponentProps<typeof EditorShell>;

/**
 * The editor around one slot, for a slot's own tests: `renderEditor({ slots: { test: TestPanel } })`. Other props are the
 * editor's; without `slots` every place shows its stand-in.
 */
export function renderEditor({
  categories = testCategories,
  size = 'portrait',
  session: sessionProps,
  bar,
  manifest,
  ...props
}: Partial<Omit<ShellProps, 'session' | 'bar'>> & {
  categories?: EditorCategory[];
  size?: EditorSize;
  session?: Partial<EditorSessionState>;
  bar?: Partial<ShellProps['bar']>;
} = {}) {
  setEditorSize(size);
  const doc = { schemaVersion: 1, globals: { 'enemy.speed': 1 }, entities: {} };
  const sessionStore = createStore<EditorSessionState>()((set) => ({
    doc,
    headRev: 1,
    buildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ',
    saved: 'saved',
    readOnly: false,
    assetRecoveryGeneration: 0,
    ephemeral: false,
    canUndo: false,
    canRedo: false,
    selection: [],
    tool: 'select',
    submit: vi.fn(),
    commitStroke: vi.fn(),
    resetInstances: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    receive: vi.fn(),
    loseLease: vi.fn(),
    resume: vi.fn(),
    leave: vi.fn(),
    setSelection: vi.fn(),
    setTool: (tool) => set({ tool }),
    ...sessionProps,
  }));
  const shell: ShellProps = {
    gameId: 'game',
    manifest: {
      controls: testControls,
      editorCategories: categories,
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
      tools: ['select'],
      ...manifest,
    } as unknown as GameManifest,
    session: sessionStore.getState(),
    sessionStore,
    bar: { disabled: false, playing: false, onPlay: vi.fn(), onEdit: vi.fn(), saved: 'Saved', ...bar },
    slots: {},
    onCommand: vi.fn(),
    onTool: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
    onInstanceCount: vi.fn(),
    defaults: doc,
    /* A test that only counts the changes needs no second spy. */
    onCommands: (make) => make(sessionStore.getState().doc).forEach((command) => shell.onCommand(command)),
    ...props,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, queryFn: () => ({ sources: [] }) } } });
  const tree = (next: Partial<ShellProps> = {}) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game?mode=edit&v=b_side']}>
        <EditorShell {...shell} {...next} session={next.session ?? sessionStore.getState()} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, shell, sessionStore, update: (next?: Partial<ShellProps>) => view.rerender(tree(next)) };
}
