// @vitest-environment jsdom
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';

import { preview } from './test-preview.mjs';
import { readCanvas } from './tools/canvas-registry.mjs';

it('registers the filter review board beside the catalogue', () => {
  const canvas = readCanvas(resolve(import.meta.dirname, 'project'));
  expect(canvas.boards['ABCatalogueFilters.dc.html']).toMatchObject({
    title: 'Catalogue: pack filter review (#2844)',
    page: 'catalogue',
    is_interactive: true,
  });
  expect(canvas.order.indexOf('ABCatalogueFilters.dc.html')).toBe(canvas.order.indexOf('ABCatalogue.dc.html') + 1);
});

function button(root, name) {
  const found = Array.from(root.querySelectorAll('button')).find(
    (element) =>
      element.getAttribute('aria-label') === name ||
      element.textContent.trim() === name ||
      element.querySelector('.nm')?.textContent.trim() === name,
  );
  expect(found, `button ${name}`).toBeDefined();
  return found;
}

function sheet(root) {
  const found = root.querySelector('[role="dialog"][aria-label="Filter by pack"]');
  expect(found).not.toBeNull();
  return found;
}

it('shows SSI as the parent and keeps sub-pack names and selection separate', () => {
  const phone = preview('AssetBrowser.dc.html', { start: 'visual/pixel/ssi/characters' });
  expect(button(phone, 'SSI (SmallScaleInt)')).toBeDefined();
  expect(Array.from(phone.querySelectorAll('.ab-asset .pk'), (item) => item.textContent)).toEqual([
    '2D HD Character Knight', 'Fantasy Tileset Isometric', '2D Character Knight', '2D Character Pack 2', '2D Character Pack 2',
  ]);
  button(phone, 'Filter by pack').click();
  const filter = sheet(phone);
  const pack = button(filter, '2D Character Pack 2');
  expect(filter.textContent).not.toContain('SSI 2D');
  expect(button(filter, 'Fantasy Tileset Isometric')).toBeDefined();
  pack.click();
  button(sheet(phone), 'Apply filters').click();
  expect(phone.querySelectorAll('.ab-asset')).toHaveLength(2);

  const desktop = preview('AssetBrowser.dc.html', { wide: true, start: 'visual/pixel/ssi/characters' });
  expect(button(desktop.querySelector('.ab-rail'), 'SSI 2D Character Pack 2')).toBeDefined();
});

it('classifies phone preview images by their actual transparency', () => {
  const phone = preview('AssetBrowser.dc.html', { start: 'visual/pixel/ssi/characters' });
  button(phone, 'Filter by pack').click();
  const image = sheet(phone).querySelector('.ab-pack-thumb img');
  Object.defineProperties(image, {
    naturalWidth: { configurable: true, value: 1 },
    naturalHeight: { configurable: true, value: 1 },
  });
  const context = { drawImage: vi.fn(), getImageData: vi.fn() };
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  try {
    context.getImageData.mockReturnValue({ data: [0, 0, 0, 0] });
    image.dispatchEvent(new Event('load'));
    expect(image.classList.contains('transparent')).toBe(true);
    expect(image.classList.contains('opaque')).toBe(false);
    context.getImageData.mockReturnValue({ data: [0, 0, 0, 255] });
    image.dispatchEvent(new Event('load'));
    expect(image.classList.contains('transparent')).toBe(false);
    expect(image.classList.contains('opaque')).toBe(true);
  } finally {
    canvas.mockRestore();
  }
});

it('shows every review state in one board with the expected initial selection', () => {
  const root = preview('ABCatalogueFilters.dc.html');
  expect(root.querySelectorAll('.review-state')).toHaveLength(11);
  expect(root.querySelector('[data-state="packs"]').textContent).toContain('Example adventurers');
  expect(root.querySelectorAll('[data-state="pack-contents"] .ab-asset')).toHaveLength(2);
  for (const name of ['sheet-open', 'sheet-selected', 'reopened', 'allowlist']) {
    expect(root.querySelector(`[data-state="${name}"] .phone`).hasAttribute('inert')).toBe(true);
  }
  const selected = root.querySelector('[data-state="sheet-selected"]');
  expect(button(sheet(selected), '2D Character Pack 2').getAttribute('aria-pressed')).toBe('true');
  const filtered = root.querySelector('[data-state="filtered"]');
  expect(filtered.querySelectorAll('.ab-asset')).toHaveLength(2);
  const reopened = root.querySelector('[data-state="reopened"]');
  expect(button(sheet(reopened), '2D Character Pack 2').getAttribute('aria-pressed')).toBe('true');
  expect(root.querySelector('[data-state="empty"]').textContent).toContain('No assets match these packs');
  expect(root.querySelector('[data-state="desktop"] .ab-ctx')).not.toBeNull();
  expect(root.querySelector('[data-state="allowlist"] a[aria-label="Back"]').getAttribute('href')).toBe(
    'ABCatalogue.dc.html',
  );
});

it('shows matching catalogue images for pack filters on phone and desktop', () => {
  const phone = preview('AssetBrowser.dc.html', { start: 'visual/pixel/ssi/characters' });
  button(phone, 'Filter by pack').click();
  const pack = button(sheet(phone), '2D Character Pack 2');
  expect(pack.querySelector('.ab-pack-thumb img')?.getAttribute('src')).toContain('2f990f2e76e5e08942d756e1a93294e8');
  expect(pack.querySelector('img')?.getAttribute('alt')).toBe('');
  const image = pack.querySelector('.ab-pack-thumb img');
  image.dispatchEvent(new Event('error'));
  expect(image.hidden).toBe(true);
  image.dispatchEvent(new Event('load'));
  expect(image.hidden).toBe(false);

  const desktop = preview('AssetBrowser.dc.html', { wide: true, start: 'visual/pixel/ssi/characters' });
  const row = button(desktop.querySelector('.ab-rail'), 'SSI 2D Character Pack 2');
  expect(row.querySelector('.ab-pack-thumb img')?.getAttribute('src')).toContain('2f990f2e76e5e08942d756e1a93294e8');
});

it('stacks item previews for multi-item packs on phone and desktop', () => {
  const phone = preview('AssetBrowser.dc.html', { start: 'visual/pixel/ssi/characters' });
  button(phone, 'Filter by pack').click();
  const pack = button(sheet(phone), '2D Character Pack 2');
  const sources = Array.from(pack.querySelectorAll('.ab-pack-thumb img'), (image) => image.getAttribute('src'));
  expect(sources).toEqual([
    expect.stringContaining('2f990f2e76e5e08942d756e1a93294e8'),
    expect.stringContaining('be6decd04f7619f238e27410fe00f9cd'),
  ]);
  const extra = pack.querySelectorAll('.ab-pack-thumb img')[1];
  extra.dispatchEvent(new Event('error'));
  expect(extra.hidden).toBe(true);
  extra.dispatchEvent(new Event('load'));
  expect(extra.hidden).toBe(false);
  const crossCategory = button(sheet(phone), 'Fantasy Tileset Isometric');
  expect(crossCategory.querySelector('.cnt').textContent).toBe('1');
  expect(Array.from(crossCategory.querySelectorAll('.ab-pack-thumb img'), (image) => image.getAttribute('src'))).toEqual([
    expect.stringContaining('5e13d91aba568994ed4a0c4657ed2c51'),
  ]);
  expect(button(sheet(phone), '2D Character Knight').querySelectorAll('.ab-pack-thumb img')).toHaveLength(1);
  pack.click();
  expect(button(sheet(phone), '2D Character Pack 2').querySelectorAll('.ab-pack-thumb img')).toHaveLength(1);
  expect(button(sheet(phone), 'Fantasy Tileset Isometric').querySelectorAll('.ab-pack-thumb img')).toHaveLength(1);

  const desktop = preview('AssetBrowser.dc.html', { wide: true, game: true, start: 'visual/pixel/ssi/characters' });
  button(desktop, 'All assets').click();
  expect(button(desktop.querySelector('.ab-rail'), 'SSI 2D Character Pack 2').querySelectorAll('.ab-pack-thumb img'))
    .toHaveLength(2);
  const desktopSingle = button(desktop.querySelector('.ab-rail'), 'SSI Fantasy Tileset Isometric');
  expect(desktopSingle.querySelector('.cnt').textContent).toBe('1');
  expect(desktopSingle.querySelectorAll('.ab-pack-thumb img')).toHaveLength(1);

  const monsters = preview('AssetBrowser.dc.html', { start: 'visual/pixel/ssi/monsters' });
  button(monsters, 'Filter by pack').click();
  expect(button(sheet(monsters), '2D HD Undead Pack 1').querySelectorAll('.ab-pack-thumb img')).toHaveLength(2);

  const environment = preview('AssetBrowser.dc.html', { start: 'visual/pixel/ssi/environment' });
  button(environment, 'Filter by pack').click();
  const tileset = button(sheet(environment), 'Fantasy Tileset Isometric');
  expect(tileset.querySelector('.cnt').textContent).toBe('4');
  expect(Array.from(tileset.querySelectorAll('.ab-pack-thumb img'), (image) => image.getAttribute('src'))).toEqual([
    expect.stringContaining('6ecd3200932a089ccb766a8b2d96b8c6'),
    expect.stringContaining('e833cb2d827d05e87d9067df668e0afe'),
  ]);

  const audio = preview('AssetBrowser.dc.html', { start: 'audio/music/chip/abschip' });
  button(audio, 'Filter by pack').click();
  const covers = Array.from(button(sheet(audio), 'Abstraction: Chiptune').querySelectorAll('.ab-pack-thumb img'));
  expect(covers).toHaveLength(2);
  expect(covers[0].getAttribute('src')).toBe(covers[1].getAttribute('src'));
});

it('keeps a selected pack image after its assets leave scope and uses a placeholder for example packs', () => {
  const allowlist = preview('AssetBrowser.dc.html', {
    surface: 'allowlist',
    game: true,
    start: 'visual/pixel/ssi/characters',
  });
  button(allowlist, 'All assets').click();
  button(allowlist, 'Filter by pack').click();
  button(sheet(allowlist), '2D Character Pack 2').click();
  button(sheet(allowlist), 'Apply filters').click();
  button(allowlist, 'Allowed').click();
  button(allowlist, 'Filter by pack, 1 on').click();
  const selected = button(sheet(allowlist), '2D Character Pack 2');
  expect(selected.querySelector('.cnt').textContent).toBe('0');
  expect(selected.querySelector('.ab-pack-thumb img')?.getAttribute('src')).toContain(
    '2f990f2e76e5e08942d756e1a93294e8',
  );

  const example = preview('AssetBrowser.dc.html', { start: 'example/lowpoly', previewDemo: true });
  button(example, 'Filter by pack').click();
  for (const name of ['Example adventurers', 'Example monsters']) {
    const thumb = button(sheet(example), name).querySelector('.ab-pack-thumb');
    expect(thumb?.querySelector('img')).toBeNull();
    expect(thumb?.querySelector('svg')).not.toBeNull();
  }
});

it('counts only results visible under the active view facet', () => {
  const root = preview('AssetBrowser.dc.html', { start: 'visual/pixel' });
  button(root, 'Filter by pack').click();
  button(sheet(root), 'SSI 2D Character Pack 2').click();
  button(sheet(root), 'Apply filters').click();
  button(root, 'Top-down').click();
  expect(root.querySelectorAll('.ab-cat')).toHaveLength(0);
  expect(root.textContent).toContain('0 assets');
  expect(root.textContent).toContain('No assets match these packs');
  button(root, 'Filter by pack, 1 on').click();
  expect(button(sheet(root), 'SSI 2D Character Pack 2').querySelector('.cnt').textContent).toBe('0');
  expect(button(sheet(root), 'Kenney Tiny Dungeon').querySelector('.cnt').textContent).toBe('7');
});

it('applies, cancels, and resets pack filters without losing the breadcrumb', () => {
  const root = preview('AssetBrowser.dc.html', { start: 'visual/pixel/ssi/characters' });
  expect(root.querySelectorAll('.ab-asset')).toHaveLength(5);

  button(root, 'Filter by pack').click();
  button(sheet(root), '2D Character Pack 2').click();
  expect(root.querySelectorAll('.ab-asset')).toHaveLength(5);
  button(sheet(root), 'Close filters').click();
  expect(root.querySelectorAll('.ab-asset')).toHaveLength(5);

  button(root, 'Filter by pack').click();
  expect(button(sheet(root), '2D Character Pack 2').getAttribute('aria-pressed')).toBe('false');
  button(sheet(root), '2D Character Pack 2').click();
  button(sheet(root), 'Apply filters').click();
  expect(root.querySelectorAll('.ab-asset')).toHaveLength(2);
  expect(root.textContent).toContain('2 assets');

  button(root, 'Filter by pack, 1 on').click();
  expect(button(sheet(root), '2D Character Pack 2').getAttribute('aria-pressed')).toBe('true');
  button(sheet(root), 'Reset').click();
  button(sheet(root), 'Apply filters').click();
  expect(root.querySelectorAll('.ab-asset')).toHaveLength(5);

  button(root, 'SSI (SmallScaleInt)').click();
  expect(root.querySelector('[aria-current="page"]').getAttribute('aria-label')).toBe('SSI (SmallScaleInt)');
});

it('filters the allowlist and retains the desktop filter rail', () => {
  const allowlist = preview('AssetBrowser.dc.html', {
    surface: 'allowlist',
    game: true,
    start: 'visual/pixel/ssi/monsters',
  });
  expect(allowlist.querySelectorAll('.ab-asset')).toHaveLength(2);
  button(allowlist, 'Filter by pack').click();
  button(sheet(allowlist), '2D HD Undead Pack 1').click();
  button(sheet(allowlist), 'Apply filters').click();
  expect(allowlist.querySelectorAll('.ab-asset')).toHaveLength(1);
  button(allowlist, 'All assets').click();
  expect(allowlist.querySelectorAll('.ab-asset')).toHaveLength(3);

  const wide = preview('AssetBrowser.dc.html', { wide: true, start: 'visual/pixel/ssi/characters' });
  expect(wide.querySelector('.ab-rail')).not.toBeNull();
  button(wide.querySelector('.ab-rail'), 'SSI 2D Character Pack 2').click();
  expect(wide.querySelectorAll('.ab-asset')).toHaveLength(2);
});

it('keeps keyboard focus in the sheet and restores it on escape', () => {
  const root = preview('AssetBrowser.dc.html', { start: 'visual/pixel/ssi/characters' }, document);
  button(root, 'Filter by pack').click();
  expect(document.activeElement.getAttribute('aria-label')).toBe('Close filters');
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
  expect(document.activeElement.getAttribute('aria-label')).toBe('Apply filters');
  button(sheet(root), '2D Character Pack 2').click();
  expect(document.activeElement.textContent).toContain('2D Character Pack 2');
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(root.querySelector('[role="dialog"][aria-label="Filter by pack"]')).toBeNull();
  expect(document.activeElement.getAttribute('aria-label')).toBe('Filter by pack');
});

it('shows a recoverable empty result when the allowlist scope changes', () => {
  const root = preview('AssetBrowser.dc.html', {
    surface: 'allowlist',
    game: true,
    start: 'visual/pixel/ssi/characters',
  });
  button(root, 'All assets').click();
  button(root, 'Filter by pack').click();
  button(sheet(root), '2D Character Pack 2').click();
  button(sheet(root), 'Apply filters').click();
  button(root, 'Allowed').click();
  expect(root.querySelectorAll('.ab-asset')).toHaveLength(0);
  expect(root.textContent).toContain('No assets match these packs');
  button(root, 'Filter by pack, 1 on').click();
  button(sheet(root), 'Reset').click();
  button(sheet(root), 'Apply filters').click();
  expect(root.querySelectorAll('.ab-asset')).toHaveLength(2);
});

it('can reset a desktop filter after the selected pack leaves the current scope', () => {
  const root = preview('AssetBrowser.dc.html', {
    surface: 'allowlist',
    game: true,
    wide: true,
    start: 'visual/pixel/ssi/characters',
  });
  button(root, 'All assets').click();
  button(root.querySelector('.ab-rail'), 'SSI 2D Character Pack 2').click();
  button(root, 'Allowed').click();
  expect(root.querySelectorAll('.ab-asset')).toHaveLength(0);
  expect(root.textContent).toContain('Reset the pack filter');
  button(root.querySelector('.ab-rail'), 'Reset pack filter').click();
  expect(root.querySelectorAll('.ab-asset')).toHaveLength(2);
});

it('keeps selected packs visible when the allowlist scope has no matching assets', () => {
  const root = preview('AssetBrowser.dc.html', {
    surface: 'allowlist',
    game: true,
    start: 'visual/pixel/ssi/characters',
  });
  button(root, 'All assets').click();
  button(root, 'Filter by pack').click();
  button(sheet(root), '2D Character Pack 2').click();
  button(sheet(root), '2D Character Knight').click();
  button(sheet(root), 'Apply filters').click();
  button(root, 'Allowed').click();
  button(root, 'Filter by pack, 2 on').click();
  expect(button(sheet(root), '2D Character Pack 2').getAttribute('aria-pressed')).toBe('true');
  expect(button(sheet(root), '2D Character Pack 2').querySelector('.cnt').textContent).toBe('0');
  button(sheet(root), '2D Character Pack 2').click();
  button(sheet(root), '2D Character Knight').click();
  button(sheet(root), 'Apply filters').click();
  expect(root.querySelectorAll('.ab-asset')).toHaveLength(2);
});
