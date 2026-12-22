import { launch, VIEWPORTS } from '@ogm/gm-verify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { checkCatalogueBrowse } from '../src/qa-catalogue-browse.js';

const app = 'https://app.example.test';
const packId = 'synty-sidekick-goblin-fighters';
const packLabel = 'SIDEKICK - Goblin Fighters';
const cover = `/api/catalog/taxonomy/thumbnails/${'a'.repeat(64)}`;
const cover2x = `/api/catalog/taxonomy/thumbnails/${'b'.repeat(64)}`;
const fallback = '/api/catalog/style-sets/lowpoly/poster';
const otherModelImage = '/api/catalog/media/other.svg';
const model = {
  title: 'Goblin fighter',
  kind: 'model',
  pack: { id: packId },
  previews: { thumb: '/api/catalog/assets/t1%3Agoblin%2Ffighter/media/tile' },
};
const sprite = {
  ...model,
  title: 'Goblin sprite',
  kind: 'sprite',
  previews: { thumb: '/api/catalog/media/sprite.svg' },
};
const category = (id: string, label: string, count: number) => ({ id, label, count });
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32"/></svg>';

let browser: Awaited<ReturnType<typeof launch>>;
beforeAll(async () => {
  browser = await launch(true, true);
});
afterAll(async () => browser?.close());

async function run(
  variation?:
    | 'no-image'
    | 'no-icon'
    | 'root-picture'
    | 'broken-model'
    | 'no-filter'
    | 'stale-filter'
    | 'root-unavailable'
    | 'second-page'
    | 'fallback-cover'
    | 'wrong-model-source',
) {
  const context = await browser.newContext(VIEWPORTS.phone);
  const secondPage = variation === 'second-page';
  await context.route(`${app}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/catalog/browser') {
      const { path, packs, cursor } = route.request().postDataJSON() as {
        path: string[];
        packs?: string[];
        cursor?: string;
      };
      if (!path.length && variation === 'root-unavailable') return route.fulfill({ status: 503 });
      const pack = category(packId, packLabel, secondPage ? 2 : 1);
      const categories =
        path.length === 0
          ? [category('visual', 'Visual', 8)]
          : path.length === 1
            ? [category('lowpoly', 'Low poly', 8)]
            : path.length === 2
              ? packs?.includes(packId) && variation !== 'no-filter'
                ? [pack]
                : [pack, category('other', 'Other', 8 - pack.count)]
              : path.length === 3
                ? [{ ...category('characters', 'Characters', pack.count), samples: [secondPage ? sprite : model] }]
                : [];
      const nextCursor = path.length === 4 && secondPage && !cursor ? 'page-two' : null;
      return route.fulfill({
        json: { categories, assets: path.length === 4 ? [nextCursor ? sprite : model] : [], nextCursor },
      });
    }
    if (path === model.previews.thumb && variation === 'broken-model') return route.fulfill({ status: 404 });
    if ([cover, cover2x, fallback, model.previews.thumb, sprite.previews.thumb, otherModelImage].includes(path))
      return route.fulfill({ contentType: 'image/svg+xml', body: image });
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
        <nav aria-label="Breadcrumbs"><button>Assets</button></nav>
        <button id="filter" aria-label="Filter" hidden>Filter</button>
        <div role="dialog" aria-label="Filter" hidden><label><input type="checkbox">${packLabel}</label><button>Apply filters</button></div>
        <div class="asset-browser-body"></div>
        <script>
          const body = document.querySelector('.asset-browser-body');
          const nav = document.querySelector('nav');
          const filters = document.querySelector('[role=dialog]');
          const button = document.querySelector('#filter');
          button.onclick = () => { filters.hidden = false; };
          const list = (body) => fetch('/api/catalog/browser', {
            method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body),
          });
          filters.querySelector('input').onchange = () => list({path: ['visual', 'lowpoly'], packs: ['${packId}'], includeWaveforms: false});
          filters.querySelector('button').onclick = () => { filters.hidden = true; render(['visual', 'lowpoly'], true); };
          async function render(path, filtered = false, cursor) {
            const response = await list({path, packs: filtered ? ['${packId}'] : undefined, cursor});
            const {categories, assets, nextCursor} = await response.json();
            if ('${variation}' === 'stale-filter' && filtered) return;
            button.hidden = path.length !== 2;
            if (path.length !== 2) filters.hidden = true;
            nav.replaceChildren(...['Assets', ...path.map((step) => ({visual:'Visual', lowpoly:'Low Poly', '${packId}':'${packLabel}', characters:'Characters'})[step])].map((label) => {
              const crumb = document.createElement('button');
              crumb.textContent = label;
              return crumb;
            }));
            if (cursor) body.querySelector('[data-load-more]')?.remove();
            else body.replaceChildren();
            body.append(...categories.map(({id, label, count}) => {
              const card = document.createElement('button');
              card.className = 'asset-browser-category';
              card.setAttribute('aria-label', (id === 'lowpoly' ? 'Low Poly' : label) + ', ' + count + ' assets');
              card.innerHTML = '<span class="asset-browser-child-count">' + count + '</span>';
              if (id === 'visual' && '${variation}' !== 'root-picture') {
                if ('${variation}' !== 'no-icon') card.innerHTML += '<svg width="30" height="30"><path d="M4 4h16v16z"/></svg>';
              } else if ('${variation}' !== 'no-image' || id !== 'lowpoly') {
                if (id === 'visual') card.innerHTML += '<svg width="30" height="30"><path d="M4 4h16v16z"/></svg>';
                card.innerHTML += '<img src="${cover}" srcset="${cover} 1x, ${cover2x} 2x" alt="">';
                if ('${variation}' === 'fallback-cover' && id === 'lowpoly') {
                  card.lastElementChild.srcset = '${cover} 1x, ${fallback} 2x';
                }
              }
              card.onclick = () => render([...path, id]);
              return card;
            }), ...assets.map(({title, previews}) => {
              const tile = document.createElement('button');
              tile.className = 'asset-browser-asset';
              tile.setAttribute('aria-label', 'Review ' + title);
              tile.innerHTML = '<img src="' + previews.thumb + '" alt="">';
              if ('${variation}' === 'wrong-model-source') {
                tile.firstElementChild.srcset = previews.thumb + ' 1x, ${otherModelImage} 2x';
              }
              if ('${variation}' === 'broken-model') {
                const other = tile.cloneNode(true);
                other.firstElementChild.src = '${otherModelImage}';
                const fragment = document.createDocumentFragment();
                fragment.append(other, tile);
                return fragment;
              }
              return tile;
            }));
            if (nextCursor) {
              const more = document.createElement('button');
              more.textContent = 'Load more';
              more.setAttribute('data-load-more', '');
              more.onclick = () => render(path, filtered, nextCursor);
              body.append(more);
            }
          }
          render([]);
        </script>`,
    });
  });
  try {
    const page = await context.newPage();
    return await checkCatalogueBrowse(page, app, 3_000);
  } finally {
    await context.close();
  }
}

it('counts a real pack filter and loads a model image on the style-first phone route', async () => {
  await expect(run()).resolves.toEqual({ before: 8, after: 1, models: 1, missingCovers: [] });
});

it('opens a category represented by a sprite and loads the rendered model on page two', async () => {
  await expect(run('second-page')).resolves.toEqual({ before: 8, after: 2, models: 1, missingCovers: [] });
});

it('reports a decoded fallback selected at phone density even when src names a generated cover', async () => {
  await expect(run('fallback-cover')).resolves.toEqual({ before: 8, after: 1, models: 1, missingCovers: ['Low Poly'] });
});

it.each([
  ['no-icon', 'Visual: no category icon'],
  ['root-picture', 'Visual: a picture instead of the category icon'],
  ['no-image', 'Low Poly: no thumbnail image'],
  ['broken-model', 'SIDEKICK Goblin model thumbnail returned HTTP 404'],
  ['wrong-model-source', 'SIDEKICK Goblin model thumbnail did not load its listed preview'],
  ['no-filter', 'pack filter did not narrow the asset count'],
  ['stale-filter', 'filtered grid did not show the selected pack count'],
  ['root-unavailable', 'catalogue browse returned HTTP 503'],
] as const)('fails the phone journey on %s', async (failure, message) => {
  await expect(run(failure)).rejects.toThrow(message);
});
