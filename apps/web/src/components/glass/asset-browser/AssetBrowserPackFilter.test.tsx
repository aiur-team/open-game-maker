import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { emptyBrowser } from './browser.testing';
import { GlassAssetBrowser } from './GlassAssetBrowser';
import type { AssetBrowserPackFilter } from './types';

const loadImages = vi.fn(async (id: string) =>
  ['one', 'two'].slice(0, id === 'single' ? 1 : 2).map((name) => ({ src: `/${id}-${name}.png` })),
);
const onChange = vi.fn();
const options = [
  { id: 'full', label: 'SSI Full Pack', shortLabel: 'Full Pack', count: 2 },
  { id: 'single', label: 'SSI Single', shortLabel: 'Single', count: 1 },
];

function Harness({ initial = [], ...filter }: Partial<AssetBrowserPackFilter> & { initial?: readonly string[] }) {
  const [selected, setSelected] = useState(initial);
  return (
    <GlassAssetBrowser
      {...emptyBrowser}
      packs={{
        label: 'Packs',
        options: options.map((option) => ({ ...option, selected: selected.includes(option.id) })),
        loadImages,
        onChange: (next) => {
          onChange(next);
          setSelected(next);
        },
        ...filter,
      }}
    />
  );
}

afterEach(() => vi.clearAllMocks());

const openSheet = () => {
  fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
  return within(screen.getByRole('dialog', { name: 'Filter' }));
};
const rail = () => within(screen.getByRole('complementary', { name: 'Asset filters' }));

it('keeps picks in the sheet until they are applied, and drops them when it closes', () => {
  render(<Harness />);
  let sheet = openSheet();
  fireEvent.click(sheet.getByRole('checkbox', { name: 'Full Pack' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Close filters' }));
  expect(onChange).not.toHaveBeenCalled();

  sheet = openSheet();
  expect(sheet.getByRole('checkbox', { name: 'Full Pack' })).not.toBeChecked();
  fireEvent.click(sheet.getByRole('checkbox', { name: 'Full Pack' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Apply filters' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(['full']);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Filter, 1 selected' })).toBeVisible();

  sheet = openSheet();
  expect(sheet.getByRole('checkbox', { name: 'Full Pack' })).toBeChecked();
  fireEvent.click(sheet.getByRole('button', { name: 'Reset' }));
  expect(onChange).toHaveBeenCalledTimes(1);
  fireEvent.click(sheet.getByRole('button', { name: 'Apply filters' }));
  expect(onChange).toHaveBeenLastCalledWith([]);
});

it('narrows at once from the rail, under full pack names, and resets there', () => {
  render(<Harness />);
  expect(rail().queryByRole('button', { name: 'Reset pack filter' })).toBeNull();
  fireEvent.click(rail().getByRole('checkbox', { name: 'SSI Single' }));
  expect(onChange).toHaveBeenLastCalledWith(['single']);
  fireEvent.click(rail().getByRole('button', { name: 'Reset pack filter' }));
  expect(onChange).toHaveBeenLastCalledWith([]);
});

it('stacks two pictures for a full pack until something is selected in the sheet', async () => {
  render(<Harness />);
  const sheet = openSheet();
  const thumb = (name: string) => sheet.getByText(name).previousElementSibling!;
  await waitFor(() => expect(thumb('Full Pack').querySelectorAll('img')).toHaveLength(2));
  expect(thumb('Full Pack')).toHaveAttribute('data-stack', 'true');
  expect(thumb('Single').querySelectorAll('img')).toHaveLength(1);
  fireEvent.click(sheet.getByRole('checkbox', { name: 'Single' }));
  expect(thumb('Full Pack').querySelectorAll('img')).toHaveLength(1);
});

it('stacks two covers for a pack of two or more, with one picture twice or blank cards, and one for a pack of one', async () => {
  const fewer = vi.fn(async (id: string) => (id === 'full' ? [{ src: '/full-one.png' }] : []));
  render(
    <Harness
      loadImages={fewer}
      options={[...options, { id: 'bare', label: 'Bare', count: 3 }].map((option) => ({ ...option, selected: false }))}
    />,
  );
  const thumb = (name: string) => rail().getByText(name).previousElementSibling!;
  await waitFor(() => expect(thumb('SSI Full Pack').querySelectorAll('img')).toHaveLength(2));
  expect(thumb('SSI Full Pack')).toHaveAttribute('data-stack', 'true');
  expect(thumb('Bare')).toHaveAttribute('data-stack', 'true');
  expect(thumb('Bare').querySelectorAll('.asset-browser-pack-blank')).toHaveLength(2);
  expect(thumb('SSI Single')).not.toHaveAttribute('data-stack');
});

it('falls back to the pack icon when its pictures do not load', async () => {
  render(<Harness />);
  const thumb = rail().getByText('SSI Single').previousElementSibling!;
  await waitFor(() => expect(thumb.querySelector('img')).not.toBeNull());
  fireEvent.error(thumb.querySelector('img')!);
  expect(thumb.querySelector('img')).toBeNull();
  expect(thumb.querySelector('svg')).not.toBeNull();
});

it('asks for pictures only once a row is on screen', async () => {
  let notify!: IntersectionObserverCallback;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        notify = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  try {
    render(<Harness />);
    expect(loadImages).not.toHaveBeenCalled();
    notify([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    await waitFor(() => expect(loadImages).toHaveBeenCalledExactlyOnceWith('single', expect.any(AbortSignal)));
  } finally {
    vi.unstubAllGlobals();
  }
});

it('says how many assets are left, and how to reset an empty result', () => {
  const { rerender } = render(<Harness resultCount={7} />);
  expect(screen.queryByText('7 assets')).toBeNull();
  rerender(<Harness key="one" initial={['single']} resultCount={1} />);
  expect(screen.getByText('1 asset')).toBeVisible();
  rerender(<Harness key="none" initial={['single']} resultCount={0} />);
  expect(screen.getByText('0 assets')).toBeVisible();
  expect(screen.getByText(/No assets match these packs/)).toBeVisible();
});

it('stops taking picks at the limit', () => {
  render(<Harness max={1} />);
  const sheet = openSheet();
  fireEvent.click(sheet.getByRole('checkbox', { name: 'Full Pack' }));
  expect(sheet.getByRole('checkbox', { name: 'Single' })).toBeDisabled();
  expect(sheet.getByRole('checkbox', { name: 'Full Pack' })).toBeEnabled();
});

it('offers the same neighbouring categories in the sheet as in the rail', () => {
  const open = vi.fn();
  render(
    <GlassAssetBrowser
      {...emptyBrowser}
      siblings={{
        label: 'music',
        options: [
          { id: 'jazz', label: 'jazz', selected: true, onClick: vi.fn() },
          { id: 'folk', label: 'folk', selected: false, onClick: open },
        ],
      }}
    />,
  );
  const names = (place: ReturnType<typeof within>) =>
    within(place.getByRole('group', { name: 'Music' }))
      .getAllByRole('button')
      .map((button) => button.textContent);
  const sheet = openSheet();
  expect(names(sheet)).toEqual(['Jazz', 'Folk']);
  fireEvent.click(sheet.getByRole('button', { name: 'Folk' }));
  expect(open).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(names(rail())).toEqual(['Jazz', 'Folk']);
});
