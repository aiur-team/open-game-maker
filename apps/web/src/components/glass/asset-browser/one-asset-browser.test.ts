import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

/*
 * Kevin 2026-12-21: "make sure the new game, catalogue, editor asset selection UI / UX is all shared code and works
 * exactly the same" and, of the thumbs, "don't introduce duplicate UX. this code should be shared in all places".
 *
 * So a component elsewhere fails here once it lists assets, draws one, or has thumbs of its own. Use the shared browser,
 * and give it what it lacks. A file below that no longer needs its exception fails too, so there can only be fewer.
 */
const shared = /^components\/(?:glass\/)?asset-browser\//;

const listsAssets = /\b(?:browserPage|cataloguePage|useAllowlist)\(|\}\/(?:assets\/allowlist|editor\/library)\b/;
const assetPicture = /<(?:CatalogueTile\w*|BrowserImage|BrowserMosaic)\b/;
const knowsAssets = /\bAssetBrowserItem\b|catalogue\/api'|\/api\/catalog\b|\}\/editor\/library\b/;
const showsChoices = /<(?:img|video)\b|\baria-(?:pressed|selected)=|\brole="(?:option|radio|checkbox)"/;
const thumbs = /\bname="thumb|[Tt]humbs (?:up|down)|'dislike'/;

const signs = {
  'lists assets': (code: string) => listsAssets.test(code),
  'draws assets': (code: string) => assetPicture.test(code) || (knowsAssets.test(code) && showsChoices.test(code)),
  'has thumbs': (code: string) => thumbs.test(code),
};

const exceptions: Record<keyof typeof signs, string[]> = {
  'lists assets': [
    'features/editor/SlotClips.tsx', // Finds the character that a clip moves.
    'features/editor/fields/AssetField.tsx', // Names what a slot holds.
    'features/editor/library/AssetLibrary.tsx', // The pieces that a creator drags into a scene.
    'routes/catalogue-detail/CatalogueDetailScreen.tsx', // What an open asset can be compared with.
  ],
  'draws assets': [
    'features/editor/cards/CardPicture.tsx', // The pieces that a creator drags into a scene.
    'features/editor/library/AssetLibrary.tsx',
    'features/editor/place/PlaceLayer.tsx',
    'features/editor/slots/sound/SoundCard.tsx', // What a slot plays now.
    'routes/catalogue-detail/CatalogueDetailScreen.tsx', // The one asset that is open.
    'routes/new/FamilyStep.tsx', // Whole styles, each by its artwork.
  ],
  'has thumbs': [
    'components/glass/GlassChrome.tsx', // Shows how an asset in the chat was rated.
    // The answers to an agent's options. #2956 brings those to one card.
    'features/commands-inbox/ReviewDeck.tsx',
    'features/commands-inbox/ReviewRows.tsx',
    'features/worker-builds/CommandReviewCard.tsx',
    'features/worker-builds/ReviewMatrix.tsx',
    'features/worker-builds/SwipeVerdict.tsx',
    'routes/review/ReviewChoice.tsx',
  ],
};

const src = resolve(process.cwd(), 'src');
const components = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.tsx') && !/\.(?:test|testing|fixture)\./.test(file))
  .map((file) => ({
    file,
    code: readFileSync(resolve(src, file), 'utf8').replaceAll(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, ''),
  }));

it.each(Object.keys(signs) as (keyof typeof signs)[])('only the shared asset browser %s', (sign) => {
  const found = components.filter(({ code }) => signs[sign](code)).map(({ file }) => file);
  // A sign that no longer matches the shared browser itself would miss a copy of it too.
  expect(found.filter((file) => shared.test(file))).not.toEqual([]);
  expect(found.filter((file) => !shared.test(file)).sort()).toEqual(exceptions[sign].sort());
});
