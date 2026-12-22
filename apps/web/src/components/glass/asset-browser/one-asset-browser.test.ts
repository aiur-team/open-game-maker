import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

/*
 * Kevin 2026-12-21: "make sure the new game, catalogue, editor asset selection UI / UX is all shared code and works
 * exactly the same" and, of the thumbs, "don't introduce duplicate UX. this code should be shared in all places".
 *
 * So a module elsewhere fails here once it lists assets, draws one, or rates with thumbs of its own. Use the shared
 * browser, and give it what it lacks. A file below that no longer needs its exception fails too, so there can only be
 * fewer.
 */
const shared = /^components\/(?:glass\/)?asset-browser\//;

const listsAssets =
  /(?<!function )\b(?:browserPage|cataloguePage|useAllowlist)\(|\}\/(?:assets\/allowlist|editor\/library)\b|["'`](?:\/api)?\/catalog\/(?:assets|browser)\b/;
const assetPicture = /<(?:CatalogueTile\w*|BrowserImage|BrowserMosaic)\b/;
// The hooks are the editor's own way to the same assets.
const knowsAssets =
  /\bAssetBrowserItem\b|catalogue\/api'|["'`](?:\/api)?\/catalog\b|\}\/editor\/library\b|\buse(?:ApprovedAssets|ItemPictures|Tracks)\(/;
// Glass buttons take `pressed` for `aria-pressed`.
const showsChoices = /<(?:img|video)\b|\b(?:aria-)?pressed=|\baria-selected=|\brole="(?:option|radio|checkbox)"/;
const thumb = /\bname=["'{]*(?:thumb(?!nail)|(?:dis)?like\b)|\b[Tt]humbs (?:up|down)|["'](?:dislike|avoid)["']/;

const signs = {
  'lists assets': (code: string) => listsAssets.test(code),
  'draws assets': (code: string) => assetPicture.test(code) || (knowsAssets.test(code) && showsChoices.test(code)),
  'rates with thumbs': (code: string) => thumb.test(code) && /\b(?:aria-)?pressed=/.test(code),
};

const exceptions: Record<keyof typeof signs, string[]> = {
  'lists assets': [
    'features/editor/SlotClips.tsx', // Finds the character that a clip moves.
    'features/editor/fields/AssetField.tsx', // Names what a slot holds.
    'features/editor/library/AssetLibrary.tsx', // The pieces that a creator drags into a scene.
    'features/editor/place/approved-assets.ts',
    'features/editor/place/figure.ts', // The clips of a piece that is being placed.
    'features/editor/slots/sound/tracks.ts', // What a slot plays now.
    'routes/catalogue-detail/CatalogueDetailScreen.tsx', // What an open asset can be compared with.
    'routes/catalogue-detail/use-animation-rigs.ts', // The characters that an open clip can move.
    'routes/new/adjust-save.ts', // Saves what a new game wants.
    'routes/new/font-catalog.ts', // The fonts of New Game's own step.
  ],
  'draws assets': [
    'components/glass/GlassAssetFlag.tsx', // The games that an open asset can go to.
    'features/editor/cards/CardPicture.tsx', // The pieces that a creator drags into a scene.
    'features/editor/library/AssetLibrary.tsx',
    'features/editor/place/AssetCards.tsx', // The last of its cards opens the shared browser.
    'features/editor/place/PlaceLayer.tsx',
    'features/editor/slots/sound/SoundCard.tsx', // What a slot plays now.
    'features/editor/slots/test.tsx', // The game's own characters, to try out.
    'routes/catalogue-detail/CatalogueDetailScreen.tsx', // The one asset that is open.
    'routes/new/FamilyStep.tsx', // Whole styles, each by its artwork.
  ],
  // The answers to an agent's options. #2956 brings those to one card, GlassReviewCard.
  'rates with thumbs': [
    'components/glass/GlassReviewCard.tsx',
    'components/glass/GlassTasks.tsx', // Shows the thumb that a past request got.
    'features/worker-builds/CommandReviewCard.tsx',
    'features/worker-builds/ReviewMatrix.tsx',
    'routes/review/ReviewChoice.tsx',
  ],
};

const src = resolve(process.cwd(), 'src');
const modules = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => /\.tsx?$/.test(file) && !/\.(?:test|testing|fixture)\./.test(file))
  .map((file) => ({
    file,
    code: readFileSync(resolve(src, file), 'utf8').replaceAll(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, ''),
  }));

it.each(Object.keys(signs) as (keyof typeof signs)[])('only the shared asset browser %s', (sign) => {
  const found = modules.filter(({ code }) => signs[sign](code)).map(({ file }) => file);
  // A sign that no longer matches the shared browser itself would miss a copy of it too.
  expect(found.filter((file) => shared.test(file))).not.toEqual([]);
  expect(found.filter((file) => !shared.test(file)).sort()).toEqual(exceptions[sign].sort());
});
