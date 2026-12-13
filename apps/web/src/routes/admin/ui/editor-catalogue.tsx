import { useState } from 'react';

import {
  GlassEditorChip,
  GlassEditorSearch,
  GlassEditorThumbnail,
  GlassEditorTile,
  GlassSegmented,
} from '../../../components/glass';
import { LIBRARY_BROWSE_OPTIONS } from '../../../features/editor/library/library-filter';
import type { Entry } from './catalogue';

const demoThumbnail = '/proto/art/dungeon.png';

function MapPicksDemo() {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('type');
  const [selected, setSelected] = useState(true);
  const [selectedAsset, setSelectedAsset] = useState(true);
  return (
    <div className="ui-demo-stack">
      <GlassEditorSearch value={search} onValueChange={setSearch} />
      <GlassSegmented
        label="Filter assets"
        density="compact"
        options={LIBRARY_BROWSE_OPTIONS}
        value={filter}
        onValueChange={setFilter}
      />
      <div className="ui-demo-row">
        <GlassEditorChip label="Ground" selected={selected} onPick={() => setSelected(!selected)} />
        <GlassEditorThumbnail
          label="Dungeon"
          url={demoThumbnail}
          selected={selectedAsset}
          onPick={() => setSelectedAsset(!selectedAsset)}
        />
      </div>
    </div>
  );
}

function ArenaTileDemo() {
  const [count, setCount] = useState(2);
  return (
    <div className="ui-demo-row">
      <GlassEditorTile label="Goblin" thumbnail={demoThumbnail} count={count} onClick={() => setCount(count + 1)} />
    </div>
  );
}

export const EDITOR_ASSET_ENTRIES: Entry[] = [
  {
    id: 'editor-map-picks',
    name: 'Map asset picks',
    status: 'use',
    rule: 'Use compact controls for filtering and choosing map assets.',
    importLine: "import { GlassEditorSearch, GlassEditorChip, GlassEditorThumbnail } from '../components/glass';",
    exports: ['GlassEditorSearch', 'GlassEditorChip', 'GlassEditorThumbnail'],
    material: 'glass',
    demo: () => <MapPicksDemo />,
  },
  {
    id: 'editor-palette',
    name: 'GlassEditorTile',
    status: 'use',
    rule: 'A compact palette tile with an optional placed count.',
    importLine: "import { GlassEditorTile } from '../components/glass';",
    exports: ['GlassEditorTile'],
    material: 'glass',
    demo: () => <ArenaTileDemo />,
  },
];
