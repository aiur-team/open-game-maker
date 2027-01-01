import { useState } from 'react';

import {
  CatalogueChip,
  CatalogueScopePacks,
  CatalogueScopeTiles,
  GlassAssetBrowser,
  LicenceBadge,
  UsedInBadge,
  type AssetBrowserItem,
  type CatalogueScopeState,
} from '../../../../components/glass';
import type { AssetBrowserVote } from '../../../../components/glass/asset-browser/types';
import { EDITOR_ALBUM_ENTRY } from '../editor-album-entry';
import { EDITOR_PLAN_ENTRY } from '../editor-plan-entry';
import { EDITOR_SHAPES_ENTRY } from '../editor-shapes-entry';
import { CatalogueSearchDemo } from '../search-catalogue';
import { SlotBrowserDemo } from '../SlotBrowserDemo';
import { lib, Row, type Collection } from './shared';

type DemoRating = { vote?: AssetBrowserVote; note?: string };
const totalsOf = ({ vote, note }: DemoRating) => ({
  up: Number(vote === 'want'),
  down: Number(vote === 'avoid'),
  notes: Number(!!note),
});

function AssetBrowserDemo() {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<readonly AssetBrowserItem[]>([]);
  const [review, setReview] = useState<Pick<AssetBrowserItem, 'review' | 'note'>>({});
  return (
    <div className="ui-demo-asset-browser">
      <GlassAssetBrowser
        breadcrumbs={[
          { id: 'assets', label: 'Assets', onClick: () => setOpen(false) },
          ...(open ? [{ id: 'visual', label: 'Visual', onClick: () => setOpen(true) }] : []),
        ]}
        categories={
          open
            ? undefined
            : [
                {
                  id: 'visual',
                  label: 'Visual',
                  subtitle: 'Kenney Mini Dungeon',
                  count: 1,
                  thumb: { src: '/proto/art/dungeon.png' },
                  onClick: () => setOpen(true),
                },
              ]
        }
        groups={
          open
            ? [
                {
                  id: 'dungeon',
                  label: 'Kenney Mini Dungeon',
                  items: [{ id: 'dungeon', name: 'Dungeon', image: '/proto/art/dungeon.png', license: 'CC0' }],
                },
              ]
            : undefined
        }
        selected={selected}
        itemReview={(item) => ({
          title: item.name,
          vote: review.review ?? undefined,
          note: review.note,
          canAllow: true,
          onApply: (vote, note) =>
            setReview((prior) => ({
              review: vote === undefined ? prior.review : vote,
              note: note === undefined ? prior.note : note,
            })),
        })}
        reviewTotals={totalsOf({ vote: review.review ?? undefined, note: review.note })}
        onToggle={(item) => setSelected((current) => (current.length ? [] : [item]))}
        onClear={() => setSelected([])}
        done={{ label: 'Attach to chat', onDone: () => setSelected([]) }}
      />
      <AudioBrowserDemo />
    </div>
  );
}

const demoTrack: AssetBrowserItem = {
  id: 'overworld',
  name: 'Overworld',
  kind: 'music',
  audio: { duration: 98, waveform: [0.3, 0.8, 0.5, 0.6, 0.9, 0.4, 0.7, 0.5, 0.8, 0.3] },
};

function AudioBrowserDemo() {
  const [selected, setSelected] = useState(false);
  const [marked, setMarked] = useState<AssetBrowserVote>();
  const [rating, setRating] = useState<DemoRating>({});
  const rate = (vote?: AssetBrowserVote | null, note?: string) =>
    setRating((prior) => ({
      vote: vote === undefined ? prior.vote : (vote ?? undefined),
      note: note === undefined ? prior.note : note,
    }));
  const toggle = () => setSelected((current) => !current);
  return (
    <GlassAssetBrowser
      surface="newgame"
      audioLayout
      breadcrumbs={[{ id: 'music', label: 'Music', onClick: () => undefined }]}
      tracks={[demoTrack]}
      albums={[{ id: 'pixel', title: 'Pixel Soundtrack', count: 1, tracks: [demoTrack], selected, onToggle: toggle }]}
      view={{ title: 'Music', count: 1, selected, onToggle: toggle }}
      selected={selected ? [demoTrack] : []}
      itemReview={(item) => ({ title: item.name, ...rating, canAllow: true, onApply: rate })}
      reviewTotals={totalsOf(rating)}
      ratings={{
        entries: rating.vote || rating.note ? [{ item: demoTrack, ...rating }] : [],
        onChange: (_, vote, note) => rate(vote, note),
        onRemove: () => rate(null, ''),
      }}
      onToggle={toggle}
      onClear={() => setSelected(false)}
      selectionVote={{
        vote: marked,
        canAllow: true,
        onVote: (vote) => setMarked((current) => (current === vote ? undefined : vote)),
      }}
      done={{
        label: 'Apply to the selection',
        onDone:
          marked &&
          (() => {
            rate(marked);
            setMarked(undefined);
            setSelected(false);
          }),
      }}
    />
  );
}

function ScopeDemo() {
  const [states, setStates] = useState<Record<string, CatalogueScopeState | undefined>>({});
  const toggle = (id: string) =>
    setStates((before) => ({
      ...before,
      [id]: before[id] === undefined ? 'included' : before[id] === 'included' ? 'excluded' : undefined,
    }));
  const art = '/proto/art/dungeon.png';
  const artist = { id: 'kenney', title: 'Kenney', subtitle: '1 pack', description: '1 pack', images: [{ src: art }] };
  const walls = { id: 'walls', label: 'Walls', assets: 4, state: states.walls };
  const pack = { id: 'castle', title: 'Castle Kit', assets: 20, image: art, inScope: states.kenney === 'included' };
  return (
    <>
      <CatalogueScopeTiles tiles={[{ ...artist, state: states.kenney }]} onToggle={toggle} />
      <CatalogueScopePacks
        packs={[{ ...pack, state: states.castle, parts: [walls] }]}
        onToggle={toggle}
        onTogglePart={toggle}
      />
    </>
  );
}

export const ASSETS_COLLECTION: Collection = {
  id: 'assets',
  title: 'Asset catalogue',
  rule: 'Use the shared asset browser for catalogue, New Game, editor and chat. Shown live on /catalogue.',
  entries: [
    {
      id: 'asset-browser',
      name: 'GlassAssetBrowser',
      status: 'use',
      rule: 'Breadcrumbs, separate filter and sort, visual cards, audio albums, a corner button that reviews, bulk selection across categories, and selection actions. New Game adds featured picks and draft totals that open the list of ratings.',
      importLine: lib('GlassAssetBrowser'),
      exports: ['GlassAssetBrowser'],
      material: 'glass',
      demo: () => <AssetBrowserDemo />,
    },
    {
      id: 'asset-browser-slot',
      name: 'GlassAssetBrowser · slot',
      status: 'use',
      rule: 'Fill a slot of the game. The check names the slot, and an animation plays its clips in the review window.',
      importLine: lib('GlassAssetBrowser'),
      exports: [],
      material: 'glass',
      demo: () => <SlotBrowserDemo />,
    },
    {
      id: 'asset-badges',
      name: 'CatalogueChip, LicenceBadge, UsedInBadge',
      status: 'use',
      rule: 'A filter chip, and the badges for an asset’s licence and where it is used.',
      importLine: lib('CatalogueChip', 'LicenceBadge', 'UsedInBadge'),
      exports: ['CatalogueChip', 'LicenceBadge', 'UsedInBadge'],
      material: 'flat',
      demo: () => (
        <Row>
          <CatalogueChip>Dungeon</CatalogueChip>
          <CatalogueChip selected outlined>
            Serif
          </CatalogueChip>
          <LicenceBadge kind="CC0" />
          <UsedInBadge count={2} />
        </Row>
      ),
    },
    {
      id: 'catalogue-scope',
      name: 'CatalogueScopeTiles, CatalogueScopePacks',
      status: 'use',
      rule: 'Choose what a game may use: artists and styles as artwork cards, packs and their parts as rows. A tap includes, the next one excludes, and the third clears the choice.',
      importLine: lib('CatalogueScopeTiles', 'CatalogueScopePacks'),
      exports: ['CatalogueScopeTiles', 'CatalogueScopePacks'],
      material: 'glass',
      demo: () => <ScopeDemo />,
    },
    {
      id: 'catalogue-tools',
      name: 'CatalogueSearch, CatalogueIcon, CatalogueDetail',
      status: 'use',
      rule: 'Search, icons and the asset detail page. Pass clearLabel to offer a Clear action when the search contains text.',
      importLine: lib('CatalogueSearch', 'CatalogueIcon', 'CatalogueDetail'),
      exports: ['CatalogueSearch', 'CatalogueIcon', 'CatalogueDetail'],
      material: 'glass',
      demo: () => <CatalogueSearchDemo />,
    },
    EDITOR_ALBUM_ENTRY,
    EDITOR_PLAN_ENTRY,
    EDITOR_SHAPES_ENTRY,
    {
      id: 'asset-previews',
      name: 'AnimationPreview, AssetPicture, AudioPreview, MapPreview, ModelPreview, SheetPreview',
      status: 'use',
      rule: 'AssetPicture shows a plain picture, and its fallback when the file cannot be had. Map previews include a minimap. Animation previews show clip poses and offer a rig switch when a compatible character is available.',
      importLine: lib('AnimationPreview', 'AssetPicture', 'AudioPreview', 'MapPreview', 'ModelPreview', 'SheetPreview'),
      exports: ['AnimationPreview', 'AssetPicture', 'AudioPreview', 'MapPreview', 'ModelPreview', 'SheetPreview'],
      material: 'flat',
    },
    {
      id: 'asset-flag',
      name: 'GlassAssetFlag',
      status: 'use',
      rule: 'Flagging an asset for review.',
      importLine: lib('GlassAssetFlag'),
      exports: ['GlassAssetFlag'],
      material: 'glass',
    },
  ],
};
