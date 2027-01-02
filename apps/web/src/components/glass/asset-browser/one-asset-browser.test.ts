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
  /(?<!function )\b(?:browserPage|cataloguePage|use(?:Allowlist|ApprovedAssets|Tracks))\(|\}\/(?:assets\/allowlist|editor\/library)\b|["'`](?:\/api)?\/catalog\/(?:assets|browser)\b/;
const assetPicture = /<(?:CatalogueTile\w*|BrowserImage|BrowserMosaic|AssetBrowserArt)\b/;
// The hooks are the editor's own way to the same assets.
const knowsAssets =
  /\bAssetBrowserItem\b|catalogue\/api'|["'`](?:\/api)?\/catalog\b|\}\/editor\/library\b|\buse(?:ApprovedAssets|ItemPictures|Tracks)\(/;
// The library's own choices take `pressed` or `selected` for `aria-pressed`.
const showsChoices =
  /<(?:img|video|option|GlassCheckbox)\b|\b(?:aria-)?(?:pressed|selected)=|\brole="(?:option|radio|checkbox)"/;
const thumb = /["'](?:thumbs(?:Up|Down)|(?:dis)?like|avoid)["']|\b[Tt]humbs (?:up|down)/;

const signs = {
  'lists assets': (code: string) => listsAssets.test(code),
  'draws assets': (code: string) => assetPicture.test(code) || (knowsAssets.test(code) && showsChoices.test(code)),
  'rates with thumbs': (code: string) => thumb.test(code) && /\b(?:aria-)?pressed=|\bonClick=/.test(code),
};

const exceptions: Record<keyof typeof signs, string[]> = {
  'lists assets': [
    'features/editor/SlotBrowser.tsx', // What a slot holds, selected when the browser opens.
    'features/editor/SlotClips.tsx', // Finds the character that a clip moves.
    'features/editor/fields/AssetField.tsx', // Names what a slot holds.
    'features/editor/library/AssetLibrary.tsx', // The pieces that a creator drags into a scene.
    'features/editor/place/AssetCards.tsx',
    'features/editor/place/approved-assets.ts',
    'features/editor/place/figure.ts', // The clips of a piece that is being placed.
    'features/editor/slots/sound.tsx', // What a slot plays now.
    'features/editor/slots/sound/tracks.ts',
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
    'routes/admin/ui/SlotBrowserDemo.tsx', // The shared browser itself, in the UI library.
    'routes/admin/ui/collections/assets.tsx',
    'routes/catalogue-detail/CatalogueDetailScreen.tsx', // The one asset that is open.
    'routes/new/FamilyStep.tsx', // Whole styles, each by its artwork.
  ],
  // The answers to an agent's options, which all have one card, GlassReviewCard.
  'rates with thumbs': [
    'components/glass/GlassChrome.tsx', // Shows the thumb of an asset that is in a chat.
    'components/glass/GlassReviewCard.tsx',
    'components/glass/GlassTasks.tsx', // Shows the thumb that a past request got, as the next two and the last do.
    'features/worker-builds/ConversationReviewRows.tsx',
    'features/worker-builds/HistoricalReviewCard.tsx',
    'features/worker-builds/ReviewCardViewer.tsx', // A picture of that card, opened large.
    'features/worker-builds/ReviewCommandCard.tsx',
  ],
};

// A route such as '/g/:gameId/*' or a type such as "image/*" starts no comment.
const withoutComments = (code: string) => code.replaceAll(/(?<![\w'"`])\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, '');

const src = resolve(process.cwd(), 'src');
const modules = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => /\.tsx?$/.test(file) && !/\.(?:test|testing|fixture)\./.test(file))
  .map((file) => ({ file, code: withoutComments(readFileSync(resolve(src, file), 'utf8')) }));

it.each(Object.keys(signs) as (keyof typeof signs)[])('only the shared asset browser %s', (sign) => {
  const found = modules.filter(({ code }) => signs[sign](code)).map(({ file }) => file);
  // A sign that no longer matches the shared browser itself would miss a copy of it too.
  expect(found.filter((file) => shared.test(file))).not.toEqual([]);
  expect(found.filter((file) => !shared.test(file)).sort()).toEqual(exceptions[sign].sort());
});

it.each<[keyof typeof signs, string]>([
  ['lists assets', "api('/catalog/assets?kind=music')"],
  ['lists assets', 'const approved = useApprovedAssets(gameId, catalogue, words);'],
  ['draws assets', '<AssetBrowserArt item={item} />'],
  ['draws assets', 'const tracks = useTracks(gameId); <select><option value={tracks[0].id} /></select>'],
  ['draws assets', "import type { Asset } from '../catalogue/api'; <GlassPictureChoice selected={picked} />"],
  ['rates with thumbs', '<GlassOrb onClick={like}><Icon name="thumbsUp" /></GlassOrb>'],
  ['rates with thumbs', "<GlassButton pressed={vote === 'avoid'}>No</GlassButton>"],
])('sees a copy that %s: %s', (sign, code) => expect(signs[sign](code)).toBe(true));

it('reads the code between a route and a comment', () => {
  expect(withoutComments("matchPath('/g/:gameId/*', path); <Copy /> /* note */")).toContain('<Copy />');
});
