import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ControlDecl, DesignDoc, EditorCategory, GameManifest } from '@ogm/contracts/browser';

import { AssetBrowserTracks } from '../../../components/glass/asset-browser/AssetBrowserTracks';
import { cornerRole, reviewOf } from '../../../components/glass/asset-browser/browser.testing';
import { stubAudio } from '../../../components/glass/asset-browser/audio.testing';
import { designServer } from '../session-test-fixtures';
import { renderEditor } from '../shell/shell.testing';
import { createIntent } from '../transactions';
import { useCarriedMusic } from '../carried-music';
import CarriedMusic from './canvas.listen';
import Sound from './sound';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));

/* The approved boards' games. The contract's tests own them, outside this app's sources. */
type Outline = { categories: EditorCategory[]; controls: ControlDecl[] };
const { outlines } = await vi.importActual<{ outlines: Record<string, Outline> }>(
  '../../../../../../packages/contracts/test/editor-outlines',
);

let sounding: ReturnType<typeof stubAudio>;
beforeEach(() => {
  localStorage.clear();
  whole = true;
  sounding = stubAudio();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pick = (name: string) => ({ id: `t1:example-pack/${name}@1` });
const media = (name: string) => `/api/catalog/media/${name}`;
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
type EditorProps = NonNullable<Parameters<typeof renderEditor>[0]>;

/** A game's Sound category over a real session, on a server that saves what it is sent. */
function open(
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

const region = (name: string) => screen.getByRole('region', { name });
const card = (name: string) => within(region(name));
const names = (name: string) => [...region(name).querySelectorAll('.ab-tname')].map((track) => track.textContent);
const press = (where: ReturnType<typeof within>, name: string | RegExp) =>
  fireEvent.click(where.getByRole(cornerRole(name), { name }));
/** Opens the asset browser on a slot, and waits for what the game approved. */
async function browse(slot: string, label: string) {
  const add = card(slot).getByRole('button', { name: 'Add from the catalogue' });
  add.focus();
  fireEvent.click(add);
  const browser = card(label);
  await browser.findAllByRole('checkbox', { name: /^Select /u });
  return browser;
}

describe('the cards', () => {
  it.each([
    [
      'Goblin Cellar',
      [
        ['Floors', 'Shuffled · floors 1–8', ['Dark Whispers', 'Cave Of The Dwarf']],
        ['Boss floor', 'One track', ['Cursed Kingdoms']],
        ['Menus', 'One track', ['A Moment Of Reflection']],
      ],
    ],
    [
      'Blobs VS Blocks',
      [
        ['Battle', 'Shuffled · one per battle', ['Back Into Action', 'Enemy Ahead']],
        ['Match', 'One track', ['Cave Of The Dwarf']],
        ['Menus', 'One track', ['A Place To Rest']],
      ],
    ],
  ] as const)('show where each track of %s plays', async (game, places) => {
    open(game);
    await screen.findByText(places[0][2][0]);
    const drawn = [...document.querySelectorAll('.ab-album')].map((place) => {
      const label = place.getAttribute('aria-label')!;
      expect(place.querySelector('.cnt')).toHaveTextContent(String(names(label).length));
      return [label, place.querySelector('.sub')?.textContent, names(label)];
    });
    expect(drawn).toEqual(places);
    expect(card(places[1][0]).getByText('3:56')).toBeVisible();
    expect(region(places[1][0]).querySelector('.ab-twave')).not.toBeNull();
  });

  it('name the place of an effect, and keep a sound the catalogue does not have', async () => {
    open('Goblin Cellar', { chip: 'Effects' });
    expect(await card('Sword').findByText('0.4 s')).toBeVisible();
    expect(region('Sword').querySelector('.sub')).toHaveTextContent('Combat');
    expect(names('Hurt')).toEqual(['Hurt']);
    expect(card('Hurt').queryByRole('button', { name: /^Play/u })).toBeNull();
    expect(card('Hurt').getByRole('button', { name: 'Remove Hurt' })).toBeEnabled();
    // It has no album art, so it gets the same kind as in the asset browser.
    expect(region('Hurt').querySelector('.asset-browser-audio-art')).toBeVisible();
    expect(region('Sword').querySelector('.asset-browser-audio-art')).toBeNull();
  });
});

it('call a track what the game calls it: in its row, on its buttons and in the asset browser', async () => {
  const own = { [pick('dark-whispers').id]: 'Floor song 1', [pick('crypt-of-echoes').id]: 'Floor song 2' };
  open('Goblin Cellar', { own });
  await screen.findByText('Cave Of The Dwarf');
  expect(names('Floors')).toEqual(['Floor song 1', 'Cave Of The Dwarf']);
  press(card('Floors'), 'Play Floor song 1');
  expect(card('Floors').getByRole('button', { name: 'Pause Floor song 1' })).toBeVisible();
  const browser = await browse('Floors', 'Add to Floors');
  expect(browser.getByRole('checkbox', { name: 'Select Floor song 2' })).toBeVisible();
  expect(browser.getByRole('checkbox', { name: 'Select Twilight Sanctuary' })).toBeVisible();
});

describe('Play while a track runs', () => {
  const bar = (playing: boolean) => ({ disabled: false, playing, onPlay: vi.fn(), onEdit: vi.fn(), saved: 'Saved' });

  /* A clip that starts again every ten seconds can't be judged in a fight. */
  it('goes on with the whole song over the game when Play is pressed, until Edit', async () => {
    const { show } = open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    press(card('Floors'), 'Play Dark Whispers');
    show({ bar: bar(true) });
    expect(screen.queryByRole('region', { name: 'Floors' })).toBeNull();
    expect(useCarriedMusic.getState()).toBe(true);
    expect(sounding()).toEqual([media('dark-whispers')]);
    await waitFor(() => expect(sounding()).toEqual([media('whole-dark-whispers')]));
    expect(document.querySelector('audio')).toHaveProperty('loop', true);

    show({ bar: bar(false) });
    expect(sounding()).toEqual([]);
    expect(useCarriedMusic.getState()).toBe(false);
    press(card('Floors'), 'Play Dark Whispers');
    expect(sounding()).toEqual([media('dark-whispers')]);
  });

  it('repeats the clip over the game when the catalogue may not send the whole song', async () => {
    whole = false;
    const { show } = open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    press(card('Floors'), 'Play Dark Whispers');
    show({ bar: bar(true) });
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/assets\/[^/]+$/u), expect.anything()),
    );
    await act(async () => {});
    expect(sounding()).toEqual([media('dark-whispers')]);
  });

  it('gives the game its own music back when the song breaks off, or a page opens over the editor', async () => {
    const { show } = open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    const carried = async () => {
      press(card('Floors'), 'Play Dark Whispers');
      show({ bar: bar(true) });
      await waitFor(() => expect(sounding()).toEqual([media('whole-dark-whispers')]));
      await act(async () => {});
    };
    await carried();
    fireEvent.error(document.querySelector('audio')!);
    expect(useCarriedMusic.getState()).toBe(false);
    show({ bar: bar(false) });

    await carried();
    show({ bar: bar(true), suspendEditorPortals: true });
    expect(sounding()).toEqual([]);
    expect(useCarriedMusic.getState()).toBe(false);
  });

  /* The assets page over a playing editor has lists of its own. */
  it('takes no track along from a page that closes over the playing editor', async () => {
    const { show } = open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    show({ bar: bar(true), suspendEditorPortals: true });
    const track = { id: 'dawn', name: 'dawn', kind: 'music', audio: { src: '/dawn.mp3' } };
    const page = render(
      <AssetBrowserTracks
        tracks={[track]}
        selected={new Set()}
        onToggle={vi.fn()}
        itemReview={reviewOf}
        onReview={vi.fn()}
      />,
    );
    press(within(page.container), 'Play dawn');
    show({ bar: bar(true) });
    expect(useCarriedMusic.getState()).toBe(false);
  });

  it('leaves the game its own music when an effect, or nothing, plays at Play', async () => {
    const { show } = open('Goblin Cellar', { chip: 'Effects' });
    await card('Sword').findByText('0.4 s');
    press(card('Sword'), 'Play Sword');
    show({ bar: bar(true) });
    expect(sounding()).toEqual([]);
    expect(useCarriedMusic.getState()).toBe(false);
  });
});

describe('playing', () => {
  it('plays one track at a time in its row, and stops when the browser opens', async () => {
    open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    press(card('Floors'), 'Play Dark Whispers');
    expect(sounding()).toEqual([media('dark-whispers')]);
    const row = card('Floors').getByText('Dark Whispers').closest('.ab-track');
    expect(row).toHaveAttribute('aria-current', 'true');
    press(card('Boss floor'), 'Play Cursed Kingdoms');
    expect(sounding()).toEqual([media('cursed-kingdoms')]);
    expect(row).not.toHaveAttribute('aria-current');
    press(card('Boss floor'), 'Pause Cursed Kingdoms');
    expect(sounding()).toEqual([]);
    press(card('Boss floor'), 'Play Cursed Kingdoms');
    await browse('Floors', 'Add to Floors');
    expect(sounding()).toEqual([]);
  });

  it('stops when a page opens over the editor, which stays mounted behind it', async () => {
    const { show } = open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    press(card('Floors'), 'Play Dark Whispers');
    show({ suspendEditorPortals: true });
    expect(sounding()).toEqual([]);
    expect(card('Floors').getByRole('button', { name: 'Play Dark Whispers' })).toBeEnabled();
  });

  it('marks only the row that plays when two places have the same track', async () => {
    open('Blobs VS Blocks');
    await screen.findByText('Enemy Ahead');
    const browser = await browse('Battle', 'Add to Battle');
    press(browser, /^Select Three Red Hearts/u);
    press(browser, 'Add to Battle');
    await card('Battle').findByText('Three Red Hearts');
    press(await browse('Match', 'Use for Match'), /^Select Three Red Hearts/u);
    press(card('Use for Match'), 'Use for Match');
    fireEvent.click(await card('Match').findByRole('button', { name: 'Play Three Red Hearts' }));
    expect(card('Match').getByRole('button', { name: 'Pause Three Red Hearts' })).toBeVisible();
    expect(card('Battle').getByRole('button', { name: 'Play Three Red Hearts' })).toBeVisible();
  });
});

describe('changing what plays', () => {
  it('adds a whole album to a pool, and the running game gets it', async () => {
    const { store, saved, gamePlays, postTransaction } = open('Goblin Cellar');
    const browser = await browse('Floors', 'Add to Floors');
    expect(browser.queryByText('Slash')).toBeNull();
    press(browser, 'Select all of dungeon album');
    fireEvent.click(await browser.findByRole('button', { name: 'Add to Floors' }));
    expect(screen.queryByRole('region', { name: 'Add to Floors' })).toBeNull();
    expect(card('Floors').getByRole('button', { name: 'Add from the catalogue' })).toHaveFocus();
    const pool = ['dark-whispers', 'cave-of-the-dwarf', 'crypt-of-echoes', 'twilight-sanctuary'].map(pick);
    await waitFor(() => expect(saved().globals['music.floors']).toEqual(pool));
    expect(gamePlays('music.floors')).toEqual(pool);
    expect(names('Floors')).toEqual(['Dark Whispers', 'Cave Of The Dwarf', 'Crypt Of Echoes', 'Twilight Sanctuary']);
    expect(postTransaction).toHaveBeenCalledTimes(1);
    await act(() => store.getState().undo());
    expect(names('Floors')).toEqual(['Dark Whispers', 'Cave Of The Dwarf']);
  });

  it('puts one track in a single slot, takes it out for silence, and fills it again', async () => {
    const { saved, gamePlays } = open('Blobs VS Blocks');
    const plays = async (value: unknown) => {
      await waitFor(() => expect(saved().globals['music.match']).toEqual(value));
      expect(gamePlays('music.match')).toEqual(value);
    };
    press(await browse('Match', 'Use for Match'), /^Select Twilight Sanctuary/u);
    press(card('Use for Match'), /^Select Crypt Of Echoes/u);
    press(card('Use for Match'), 'Use for Match');
    await plays(pick('crypt-of-echoes'));
    expect(names('Match')).toEqual(['Crypt Of Echoes']);
    press(card('Match'), 'Remove Crypt Of Echoes');
    await plays(null);
    expect(names('Match')).toEqual(['Silent']);
    expect(region('Match').querySelector('.cnt')).toHaveTextContent('0');
    press(await browse('Match', 'Use for Match'), /^Select Three Red Hearts/u);
    press(card('Use for Match'), 'Use for Match');
    await plays(pick('three-red-hearts'));
  });

  it('empties a pool one track at a time, and moves the focus on', async () => {
    const { saved, gamePlays } = open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    const remove = async (track: string, left: unknown[]) => {
      const button = card('Floors').getByRole('button', { name: `Remove ${track}` });
      button.focus();
      fireEvent.click(button);
      await waitFor(() => expect(saved().globals['music.floors']).toEqual(left));
      expect(gamePlays('music.floors')).toEqual(left);
    };
    await remove('Dark Whispers', [pick('cave-of-the-dwarf')]);
    expect(card('Floors').getByRole('button', { name: 'Remove Cave Of The Dwarf' })).toHaveFocus();
    await remove('Cave Of The Dwarf', []);
    expect(names('Floors')).toEqual(['Silent']);
    expect(card('Floors').getByRole('button', { name: 'Add from the catalogue' })).toHaveFocus();
  });

  it('adds only what a pool does not have yet, and says so when that is nothing', async () => {
    const { gamePlays, postTransaction } = open('Goblin Cellar');
    press(await browse('Floors', 'Add to Floors'), /^Select Three Red Hearts/u);
    press(card('Add to Floors'), 'Add to Floors');
    await waitFor(() => expect(postTransaction).toHaveBeenCalledTimes(1));
    const browser = await browse('Floors', 'Add to Floors');
    press(browser, /^Select Three Red Hearts/u);
    press(browser, 'Add to Floors');
    expect(await browser.findByText('Already in Floors')).toBeVisible();
    press(browser, /^Select Crypt Of Echoes/u);
    press(browser, 'Add to Floors');
    await waitFor(() => expect(postTransaction).toHaveBeenCalledTimes(2));
    expect(gamePlays('music.floors')).toEqual(
      ['dark-whispers', 'cave-of-the-dwarf', 'three-red-hearts', 'crypt-of-echoes'].map(pick),
    );
  });

  it('goes back to what the game ships, one place at a time', async () => {
    const { shell } = open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    expect(screen.queryByRole('button', { name: /^Reset/u })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Revert' })).toBeNull();
    press(card('Boss floor'), 'Remove Cursed Kingdoms');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reset Boss floor' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Revert' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save as default' })).toBeEnabled();
    press(card('Boss floor'), 'Reset Boss floor');
    const [changes] = vi.mocked(shell.onPanelRevert!).mock.lastCall!;
    expect(changes.flatMap(({ resets }) => resets)).toEqual([
      { op: 'reset', control: 'music.boss', targets: 'global' },
    ]);
  });
});

describe('when nothing can change', () => {
  it('still plays, and keeps the focus on the button', async () => {
    const { postTransaction } = open('Goblin Cellar', { session: { readOnly: true } });
    await screen.findByText('Dark Whispers');
    for (const name of ['Remove Dark Whispers', 'Add from the catalogue']) {
      const button = card('Floors').getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      button.focus();
      fireEvent.click(button);
      expect(button).toHaveFocus();
    }
    expect(postTransaction).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Add to Floors' })).toBeNull();
    press(card('Floors'), 'Play Dark Whispers');
    expect(sounding()).toEqual([media('dark-whispers')]);
  });

  it('closes the asset browser for good when edit access is lost', async () => {
    const { store, postTransaction } = open('Goblin Cellar');
    await browse('Floors', 'Add to Floors');
    const browser = () => screen.queryByRole('region', { name: 'Add to Floors' });
    expect(browser()).toBeVisible();
    act(() => store.setState({ readOnly: true }));
    expect(browser()).toBeNull();
    act(() => store.setState({ readOnly: false }));
    expect(browser()).toBeNull();
    expect(postTransaction).not.toHaveBeenCalled();
  });

  it('puts the tracks back and says why when the server refuses one', async () => {
    const { postTransaction, gamePlays } = open('Goblin Cellar');
    postTransaction.mockResolvedValueOnce({
      ok: false,
      kind: 'asset-unavailable',
      message: 'Nothing was changed.',
    } as Awaited<ReturnType<typeof postTransaction>>);
    press(await browse('Boss floor', 'Use for Boss floor'), /^Select Three Red Hearts/u);
    press(card('Use for Boss floor'), 'Use for Boss floor');
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was changed.');
    expect(postTransaction.mock.calls[0]![0].commands).toMatchObject([{ value: pick('three-red-hearts') }]);
    expect(names('Boss floor')).toEqual(['Cursed Kingdoms']);
    expect(gamePlays('music.boss')).toEqual(pick('cursed-kingdoms'));
  });
});

it('keeps the other settings and actions of the chip', async () => {
  const sound = outlines['Goblin Cellar']!.categories.find(({ id }) => id === 'sound')!;
  const mixed = {
    ...sound,
    subcategories: [
      {
        ...{ id: 'music', label: 'Music', kind: 'controls', controls: ['volume.music', 'music.boss'] },
        actions: [{ id: 'sound.test', label: 'Test speakers' }],
      },
    ],
  } as EditorCategory;
  const onPanelAction = vi.fn();
  const { gamePlays } = open('Goblin Cellar', { categories: [mixed], onPanelAction });
  await screen.findByText('Cursed Kingdoms');
  fireEvent.change(screen.getByRole('slider', { name: 'Music' }), { target: { value: '40' } });
  await waitFor(() => expect(gamePlays('volume.music')).toBe(40));
  fireEvent.click(screen.getByRole('button', { name: 'Test speakers' }));
  expect(onPanelAction).toHaveBeenCalledWith('sound.test');
});
