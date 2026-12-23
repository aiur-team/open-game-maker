import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { AnimationPreview, GlassAssetBrowser, type AssetBrowserItem } from '../../../components/glass';
import type { AssetBrowserVote } from '../../../components/glass/asset-browser/types';
import { catalogueAsset, catalogueMediaUrl } from '../../catalogue/api';

const hero: AssetBrowserItem = {
  id: 't1:kenney-mini-dungeon/character-human@2.0',
  name: 'Character human',
  image: '/proto/art/dungeon.png',
  license: 'CC0',
};

/** The shared browser as the editor opens it for an animation slot. WebGL starts only with the asset's window. */
export function SlotBrowserDemo() {
  const [selected, setSelected] = useState(false);
  const [vote, setVote] = useState<AssetBrowserVote | undefined>('want');
  return (
    <div className="ui-demo-asset-browser">
      <GlassAssetBrowser
        surface="picks"
        breadcrumbs={[{ id: 'assets', label: 'Assets', onClick: () => undefined }]}
        groups={[{ id: 'slot', items: [hero] }]}
        selected={selected ? [hero] : []}
        itemReview={({ id, name }) => ({
          title: name,
          vote,
          canAllow: true,
          media: <Clips id={id} onChoose={() => setSelected(true)} />,
          onApply: (next) => {
            if (next !== undefined) setVote(next ?? undefined);
          },
        })}
        onToggle={() => setSelected(!selected)}
        onClear={() => setSelected(false)}
        done={{ label: 'Use for Attack', onDone: () => setSelected(false) }}
      />
    </div>
  );
}

function Clips({ id, onChoose }: { id: string; onChoose(): void }) {
  const { data: asset, isPending } = useQuery({
    queryKey: ['catalogue-asset', id],
    queryFn: ({ signal }) => catalogueAsset(id, signal),
    retry: false,
  });
  const source = catalogueMediaUrl(asset?.previews.source);
  if (isPending) return <p role="status">Loading preview…</p>;
  if (!asset?.clips || !source) return <p role="alert">Preview unavailable</p>;
  return <AnimationPreview compact source={source} clips={asset.clips} onClipSelect={onChoose} />;
}
