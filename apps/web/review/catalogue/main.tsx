import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AssetTile, CatalogueChip, CatalogueIcon, CatalogueSearch, LicenceBadge } from '../../src/components/glass';
import '../../src/glass-tokens.css';

function Preview() {
  const [search, setSearch] = useState('');
  return (
    <main
      style={{ padding: 24, background: 'var(--ogm-ground-night)', color: 'var(--ogm-ink-ink)', minHeight: '100vh' }}
    >
      <h1>Catalogue components</h1>
      <div style={{ position: 'relative', marginBottom: 16 }}>
        <CatalogueSearch value={search} onChange={setSearch} />
      </div>
      <CatalogueChip selected>
        <CatalogueIcon name="model" />
        Models
      </CatalogueChip>{' '}
      <CatalogueChip>Pack</CatalogueChip>
      <div style={{ display: 'flex', gap: 12, marginTop: 20 }}>
        <div style={{ width: 110 }}>
          <AssetTile
            title="Knight"
            pack="KayKit"
            licence="CC0"
            usedInCount={2}
            usedInUnit="place"
            selectionMarker="selected"
            selected
          />
        </div>
        <div style={{ width: 110 }}>
          <AssetTile title="Fire burst" pack="VFX" licence="NoAI" />
        </div>
      </div>
      <div style={{ position: 'relative', height: 32, marginTop: 20 }}>
        <LicenceBadge kind="Credit" />
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
