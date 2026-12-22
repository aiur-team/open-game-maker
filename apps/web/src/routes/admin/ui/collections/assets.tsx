import { useState } from 'react';

import {
  AssetTile,
  AudioAssetTile,
  CatalogueChip,
  CatalogueScopeTile,
  GlassAssetBrowser,
  LicenceBadge,
  UsedInBadge,
  type AssetBrowserItem,
} from '../../../../components/glass';
import type { AssetBrowserVote } from '../../../../components/glass/asset-browser/types';
import { EDITOR_ALBUM_ENTRY } from '../editor-album-entry';
import { EditorPickerDemo } from '../EditorPickerDemo';
import { CatalogueSearchDemo } from '../search-catalogue';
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

function ScopeTileDemo() {
  const [state, setState] = useState<'included' | 'excluded'>();
  return (
    <div className="ui-demo-tile">
      <CatalogueScopeTile
        title="Kenney"
        subtitle="1 pack"
        description="1 pack"
        images={[{ src: '/proto/art/dungeon.png' }]}
        state={state}
        onClick={() => setState(state === undefined ? 'included' : state === 'included' ? 'excluded' : undefined)}
      />
    </div>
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
      rule: 'Breadcrumbs, separate filter and sort, visual cards, audio albums, one select all per album or filtered view, and selection actions. New Game adds featured picks and draft totals that open the list of ratings.',
      importLine: lib('GlassAssetBrowser'),
      exports: ['GlassAssetBrowser'],
      material: 'glass',
      demo: () => <AssetBrowserDemo />,
    },
    {
      id: 'asset-tile',
      name: 'AssetTile, CatalogueChip, LicenceBadge, UsedInBadge',
      status: 'use',
      rule: 'A pack or asset in a grid, with its licence and where it is used.',
      importLine: lib('AssetTile', 'CatalogueChip', 'LicenceBadge', 'UsedInBadge'),
      exports: ['AssetTile', 'CatalogueChip', 'LicenceBadge', 'UsedInBadge'],
      material: 'flat',
      demo: () => (
        <Row>
          <CatalogueChip>Dungeon</CatalogueChip>
          <CatalogueChip selected outlined>
            Serif
          </CatalogueChip>
          <LicenceBadge kind="CC0" />
          <UsedInBadge count={2} />
          <div className="ui-demo-tile">
            <AssetTile
              title="Dungeon"
              pack="Kenney Mini Dungeon"
              image="/proto/art/dungeon.png"
              licence="CC0"
              usedInCount={3}
              usedInUnit="pack"
            />
          </div>
        </Row>
      ),
    },
    {
      id: 'catalogue-scope-tile',
      name: 'CatalogueScopeTile',
      status: 'use',
      rule: 'Choose an artist or style with an artwork card. The check includes it, the minus excludes it, and the empty square clears the choice.',
      importLine: lib('CatalogueScopeTile'),
      exports: ['CatalogueScopeTile'],
      material: 'flat',
      demo: () => <ScopeTileDemo />,
    },
    {
      id: 'audio-asset-tile',
      name: 'AudioAssetTile',
      status: 'use',
      rule: 'A cached waveform and playback progress in an audio asset grid.',
      importLine: lib('AudioAssetTile'),
      exports: ['AudioAssetTile'],
      material: 'flat',
      demo: () => (
        <div className="ui-demo-tile">
          <AudioAssetTile
            title="Forest ambience"
            pack="Sound collection"
            kind="sfx"
            licence="In-game"
            peaks={[0.1, 0.3, 0.7, 0.4, 0.9, 0.5, 0.2, 0.6]}
            progress={0.4}
          />
        </div>
      ),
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
    {
      id: 'editor-picker-animation',
      name: 'EditorPicker · animation',
      status: 'use',
      rule: 'Compare and swap compatible clips in an animation slot.',
      importLine: lib('EditorPicker'),
      exports: ['EditorPicker'],
      material: 'glass',
      demo: () => <EditorPickerDemo kind="animation" />,
    },
    {
      id: 'editor-picker-music',
      name: 'EditorPicker · music',
      status: 'use',
      rule: 'Preview and swap tracks in a music slot.',
      importLine: lib('EditorPicker'),
      exports: [],
      material: 'glass',
      demo: () => <EditorPickerDemo kind="music" />,
    },
    EDITOR_ALBUM_ENTRY,
    {
      id: 'asset-previews',
      name: 'AnimationPreview, AudioPreview, MapPreview, ModelPreview, SheetPreview',
      status: 'use',
      rule: 'Map previews include a minimap. Animation previews show clip poses and offer a rig switch when a compatible character is available.',
      importLine: lib('AnimationPreview', 'AudioPreview', 'MapPreview', 'ModelPreview', 'SheetPreview'),
      exports: ['AnimationPreview', 'AudioPreview', 'MapPreview', 'ModelPreview', 'SheetPreview'],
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
