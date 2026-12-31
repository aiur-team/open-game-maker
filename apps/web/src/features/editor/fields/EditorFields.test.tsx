import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cornerRole } from '../../../components/glass/asset-browser/browser.testing';
import { editorFieldSchema, type EditorField } from '@ogm/contracts/browser';

import { stubAudio } from '../../../components/glass/asset-browser/audio.testing';
import { api } from '../../../lib/api/client';
import { useEditorShell } from '../shell';
import { renderEditor } from '../shell/shell.testing';
import { EditorFields, fieldDefaults } from './EditorFields';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/client', async (actual) => ({ ...(await actual<object>()), api: vi.fn() }));
vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const options = (...values: string[]) => values.map((value) => ({ value, label: value.toUpperCase() }));
const field = (declared: object) => editorFieldSchema.parse(declared);
const patrol = field({ id: 'patrol', label: 'Patrol', kind: 'toggle', default: true });
const facing = field({ id: 'facing', label: 'Facing', kind: 'choice', options: options('n', 's'), default: 's' });
const drops = field({
  id: 'drops',
  label: 'Drops',
  kind: 'tags',
  options: options('coin', 'potion', 'key'),
  default: ['coin'],
});
const speed = field({ id: 'speed', label: 'Speed', kind: 'slider', min: 0, max: 3, step: 0.5, unit: '×', default: 1 });
const floors = field({ id: 'floors', label: 'Floors', kind: 'range', min: 1, max: 9, default: [2, 3] });
const attack = field({ id: 'attack', label: 'Attack', kind: 'asset', assetKind: 'sfx' });
const cries = field({ id: 'cries', label: 'Cries', kind: 'asset', assetKind: 'sfx', list: true });

/** The inputs as an owner uses them: it keeps the values and hands them back. */
function Owner({
  fields,
  values,
  onChange,
  disabled,
}: {
  fields: EditorField[];
  values?: object;
  onChange(id: string, value: unknown): void;
  disabled?: boolean;
}) {
  const [current, setCurrent] = useState<Record<string, unknown>>({ ...values });
  return (
    <EditorFields
      fields={fields}
      values={current}
      disabled={disabled}
      onChange={(id, value) => {
        onChange(id, value);
        setCurrent((before) => ({ ...before, [id]: value }));
      }}
    />
  );
}

const pressed = (group: string) =>
  within(screen.getByRole('group', { name: group }))
    .getAllByRole('button', { pressed: true })
    .map(({ textContent }) => textContent);
const slide = (name: string, value: number) =>
  fireEvent.change(screen.getByRole('slider', { name }), { target: { value: String(value) } });

describe('the inputs', () => {
  const fields = [patrol, facing, drops, speed, floors];

  it('show each default until there is a value', () => {
    const { rerender } = render(<EditorFields fields={fields} values={{}} onChange={vi.fn()} />);
    expect(screen.getByRole('switch', { name: 'Patrol' })).toBeChecked();
    expect(pressed('Facing')).toEqual(['S']);
    expect(pressed('Drops')).toEqual(['COIN']);
    expect(screen.getByRole('slider', { name: 'Speed' })).toHaveValue('1');
    expect(screen.getByText('1×')).toBeVisible();
    expect(screen.getByRole('slider', { name: 'Floors from' })).toHaveValue('2');
    expect(screen.getByRole('slider', { name: 'Floors to' })).toHaveValue('3');
    expect(screen.getByText('2–3')).toBeVisible();

    const values = { patrol: false, facing: 'n', drops: [], speed: 0, floors: [4, 4] };
    rerender(<EditorFields fields={fields} values={values} onChange={vi.fn()} />);
    expect(screen.getByRole('switch', { name: 'Patrol' })).not.toBeChecked();
    expect(pressed('Facing')).toEqual(['N']);
    expect(within(screen.getByRole('group', { name: 'Drops' })).queryByRole('button', { pressed: true })).toBeNull();
    expect(screen.getByText('0×')).toBeVisible();
    expect(screen.getByText('4')).toBeVisible();
  });

  it('hand each new value back under its field', () => {
    const onChange = vi.fn();
    render(<Owner fields={fields} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Patrol' }));
    expect(onChange).toHaveBeenLastCalledWith('patrol', false);
    fireEvent.click(screen.getByRole('button', { name: 'N' }));
    expect(onChange).toHaveBeenLastCalledWith('facing', 'n');
    fireEvent.click(screen.getByRole('button', { name: 'KEY' }));
    expect(onChange).toHaveBeenLastCalledWith('drops', ['coin', 'key']);
    fireEvent.click(screen.getByRole('button', { name: 'COIN' }));
    expect(onChange).toHaveBeenLastCalledWith('drops', ['key']);
    slide('Speed', 2.5);
    expect(onChange).toHaveBeenLastCalledWith('speed', 2.5);
    slide('Floors to', 6);
    expect(onChange).toHaveBeenLastCalledWith('floors', [2, 6]);
    slide('Floors from', 8);
    expect(onChange).toHaveBeenLastCalledWith('floors', [8, 8]);
    slide('Floors to', 5);
    expect(onChange).toHaveBeenLastCalledWith('floors', [5, 5]);
  });

  it('all stop when disabled', () => {
    render(<EditorFields fields={fields} values={{}} onChange={vi.fn()} disabled />);
    for (const input of [
      ...screen.getAllByRole('button'),
      ...screen.getAllByRole('slider'),
      screen.getByRole('switch'),
    ])
      expect(input).toBeDisabled();
  });
});

describe('a catalogue pick', () => {
  const sound = (id: string, title: string) => ({
    id,
    title,
    kind: 'sfx',
    pack: { id: 'pack', title: 'Pack' },
    license: 'CC0',
    rights: { uses: ['in-game'], attribution: null },
    previews: { source: `/api/catalog/media/${title}` },
  });
  const show = (declared: EditorField, values?: object) => {
    const assets = [sound('t1:pack/slash', 'Slash'), sound('t1:pack/roar', 'Roar')];
    vi.mocked(api).mockResolvedValue({ assets: assets.map((asset) => ({ id: asset.id, asset })) });
    stubAudio();
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json(
        url === '/api/catalog/browser'
          ? { assets, categories: [], trail: [], packs: { pack: 2 }, nextCursor: null, editorFilterApplied: true }
          : { packs: [], nodes: [] },
      ),
    );
    const onChange = vi.fn();
    const Panel = () => {
      const { readOnly } = useEditorShell().editor.session;
      return <Owner fields={[declared]} values={values} onChange={onChange} disabled={readOnly} />;
    };
    const { shell, update } = renderEditor({ slots: { assets: Panel } });
    return { onChange, setReadOnly: (readOnly: boolean) => update({ session: { ...shell.session, readOnly } }) };
  };
  const press = async (name: string) => {
    fireEvent.click(await screen.findByRole(cornerRole(name), { name }));
    await act(async () => {});
  };

  it('comes from the shared browser, and gives way to the game’s own when it is removed', async () => {
    const { onChange } = show(attack);
    await press('Attack: choose');
    await press('Select Roar, thumbs up');
    await press('Use for Attack');
    expect(onChange).toHaveBeenLastCalledWith('attack', { id: 't1:pack/roar' });
    expect(screen.queryByRole('region', { name: 'Use for Attack' })).toBeNull();

    await press('Remove Roar');
    expect(onChange).toHaveBeenLastCalledWith('attack', undefined);
    expect(screen.getByRole('button', { name: 'Attack: choose' })).toHaveFocus();
  });

  it('closes the shared browser for good when edit access is lost', async () => {
    const { onChange, setReadOnly } = show(attack);
    await press('Attack: choose');
    const browser = () => screen.queryByRole('region', { name: 'Use for Attack' });
    expect(browser()).toBeVisible();
    setReadOnly(true);
    expect(browser()).toBeNull();
    setReadOnly(false);
    expect(browser()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('has a name in words where only its id or a clip is known', async () => {
    const swing = field({ id: 'swing', label: 'Swing', kind: 'asset', assetKind: 'animation' });
    show(swing, { swing: { id: 't1:mini-dungeon/character-human@2.0', clip: 'attack-melee-right' } });
    expect(await screen.findByRole('button', { name: 'Swing: Attack melee right' })).toBeVisible();
    cleanup();
    show(attack, { attack: { id: 't1:ambient/cluster-b@v1' } });
    expect(await screen.findByRole('button', { name: 'Attack: Cluster b' })).toHaveTextContent('Cluster b');
  });

  it('joins the others in a field that takes several', async () => {
    const { onChange } = show(cries, { cries: [{ id: 't1:pack/slash' }] });
    await press('Cries: choose');
    await press('Select Roar, thumbs up');
    await press('Add to Cries');
    expect(onChange).toHaveBeenLastCalledWith('cries', [{ id: 't1:pack/slash' }, { id: 't1:pack/roar' }]);

    await press('Remove Slash');
    expect(onChange).toHaveBeenLastCalledWith('cries', [{ id: 't1:pack/roar' }]);
    await press('Remove Roar');
    expect(onChange).toHaveBeenLastCalledWith('cries', undefined);
  });
});

describe('fieldDefaults', () => {
  it('starts from the item’s own data where it names the field, else from the declared default', () => {
    expect(fieldDefaults([patrol, speed, floors, attack])).toEqual({ patrol: true, speed: 1, floors: [2, 3] });
    expect(fieldDefaults([patrol, speed, attack], { patrol: false, speed: 0, attack: { id: 'a' }, armour: 3 })).toEqual(
      {
        patrol: false,
        speed: 0,
        attack: { id: 'a' },
      },
    );
  });

  it('is not fooled by a field named like an object’s own parts', () => {
    const odd = field({ id: 'constructor', label: 'Constructor', kind: 'toggle', default: false });
    expect(fieldDefaults([odd])).toEqual({ constructor: false });
  });
});
