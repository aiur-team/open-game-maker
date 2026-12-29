import { act, fireEvent, screen, within } from '@testing-library/react';
import { vi } from 'vitest';

import type { ControlDecl, DesignDoc, EditorCategory, GameManifest } from '@ogm/contracts/browser';

import { designServer } from '../../session-test-fixtures';
import { renderEditor } from '../../shell/shell.testing';
import { createIntent } from '../../transactions';
import CarriedMusic from '../canvas.listen';
import Sound from '../sound';

/* The approved boards' games. The contract's tests own them, outside this app's sources. */
type Outline = { categories: EditorCategory[]; controls: ControlDecl[] };
export const { outlines } = await vi.importActual<{ outlines: Record<string, Outline> }>(
  '../../../../../../../packages/contracts/test/editor-outlines',
);

export const pick = (name: string) => ({ id: `t1:example-pack/${name}@1` });
export const media = (name: string) => `/api/catalog/media/${name}`;
/* What the game approved: two albums of music and one effect. */
const albums = { dungeon: ['twilight-sanctuary', 'crypt-of-echoes'], battle: ['three-red-hearts'], blades: ['slash'] };
const effects = ['sword', 'hurt', 'button', 'chain', 'slash'];

function catalogueAsset(id: string) {
  const name = id.split('/')[1]!.split('@')[0]!;
  const pack = Object.entries(albums).find(([, tracks]) => tracks.includes(name))?.[0] ?? 'example';
  return {
    id,
    title: name.replaceAll('-', ' ').replaceAll(/\b\w/gu, (letter) => letter.toUpperCase()),
    kind: effects.includes(name) ? 'sfx' : 'music',
    pack: { id: pack, title: `${pack} album` },
    rights: { uses: ['in-game'] },
    durationSeconds: effects.includes(name) ? 0.42 : 236,
    previews: { source: media(name), thumb: media(`${name}.jpg`) },
    waveform: { url: `/api/catalog/assets/${name}/waveform`, peaks: [0.2, 0.8] },
  };
}

/* Whether the rights let the catalogue send a whole song. */
let whole = true;
export const allowWhole = (is: boolean) => void (whole = is);
export type EditorProps = NonNullable<Parameters<typeof renderEditor>[0]>;

/** A game's Sound category over a real session, on a server that saves what it is sent. */
export function open(
  game: string,
  { chip = 'Music', own, ...props }: EditorProps & { chip?: string; own?: Record<string, string> } = {},
) {
  const { categories, controls: declared } = outlines[game]!;
  const controls = declared.map((control) =>
    own && control.widget.kind === 'asset' ? { ...control, widget: { ...control.widget, names: own } } : control,
  );
  const defaults: DesignDoc = {
    schemaVersion: 1,
    globals: Object.fromEntries(controls.map((control) => [control.id, control.default])),
    entities: {},
  };
  const approved = Object.values(albums).flatMap((names) => names.map(pick));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith('/allowlist')) return Response.json({ assets: approved });
      /* One asset in full. The lists have a short clip of each. */
      const full = /\/assets\/([^/]+)$/u.exec(input)?.[1];
      if (full) {
        const asset = catalogueAsset(decodeURIComponent(full));
        return Response.json({
          ...asset,
          previews: whole ? { source: asset.previews.source.replace('/media/', '/media/whole-') } : {},
        });
      }
      if (!input.endsWith('/browser')) return Response.json({ packs: [], nodes: [] });
      const { allowed, editorKind } = JSON.parse(String(init!.body)) as {
        allowed: { ids: string[] };
        editorKind?: string;
      };
      const assets = allowed.ids
        .filter((id) => !id.includes('hurt'))
        .map(catalogueAsset)
        .filter(({ kind }) => !editorKind || kind === editorKind);
      const packs = Object.fromEntries(assets.map(({ pack }) => [pack.id, 2]));
      return Response.json({ assets, categories: [], packs, trail: [], nextCursor: null, editorFilterApplied: true });
    }),
  );
  const server = designServer(defaults);
  const { store } = server;
  const { shell, update } = renderEditor({
    categories: categories.filter(({ id }) => id === 'sound'),
    manifest: { controls } as unknown as GameManifest,
    slots: { sound: Sound, layers: [CarriedMusic] },
    compareRoot: document.body,
    defaults,
    onPanelRevert: vi.fn(),
    onPanelSave: vi.fn(),
    onCommand: (command) => {
      const { doc, submit } = store.getState();
      void submit(createIntent(doc, [command], 'Change sound'));
    },
    ...props,
  });
  const show = (next?: Parameters<typeof update>[0]) =>
    update({ session: { ...store.getState(), ...props.session }, ...next });
  show();
  store.subscribe(() => act(show));
  fireEvent.click(within(screen.getByRole('group', { name: 'Subcategories' })).getByText(chip));
  /** What the running game was told to play there last. */
  const gamePlays = (control: string) => (server.applyDesign.mock.lastCall![0] as DesignDoc).globals[control];
  return { ...server, shell, gamePlays, show };
}

export const region = (name: string) => screen.getByRole('region', { name });
export const card = (name: string) => within(region(name));
