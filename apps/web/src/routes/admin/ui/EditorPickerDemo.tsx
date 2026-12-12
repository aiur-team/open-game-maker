import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import {
  EditorPicker,
  GlassButton,
  type EditorAssetSelection,
  type EditorPickerAsset,
} from '../../../components/glass';
import { assetPickerOptions } from '../../../features/editor/asset-picker-options';
import { catalogueAsset } from '../../catalogue/api';

const examples = {
  animation: {
    title: 'Hero · attack',
    cards: ['t1:kenney-mini-dungeon/character-human@2.0'],
    initialClip: 'attack-melee-right',
  },
  music: {
    title: 'Arena · music',
    cards: [
      't1:sidetrax-64-ambient-music-02/cluster-b@v1',
      't1:sidetrax-79-drama-02/silencia@v1',
      't1:humble-audio-16-bit-action-platformer-music/audio-achieving-victory-16-bit-wav-51c99f0c96@v1',
    ],
    initialClip: undefined,
  },
};

type Kind = keyof typeof examples;

/** Open the real player only when requested so browsing the library does not start media or WebGL. */
export function EditorPickerDemo({ kind }: { kind: Kind }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div>
        <GlassButton aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Close preview' : 'Open preview'}
        </GlassButton>
      </div>
      {open && <PickerPreview kind={kind} />}
    </>
  );
}

function PickerPreview({ kind }: { kind: Kind }) {
  const example = examples[kind];
  const preview = useQuery({
    queryKey: ['editor-picker-demo', kind],
    queryFn: async ({ signal }) => {
      const cards = await Promise.allSettled(example.cards.map((id) => catalogueAsset(id, signal)));
      const assets = cards.flatMap((card) => (card.status === 'fulfilled' ? assetPickerOptions(card.value, kind) : []));
      const options = kind === 'animation' ? assets.filter((asset) => asset.clip?.startsWith('attack-')) : assets;
      if (options.length < 2) throw new Error('The preview needs at least two playable choices.');
      return options;
    },
    // Let a failed request fall back to cached choices when the browser reports it is offline.
    networkMode: 'always',
    refetchOnMount: 'always',
    retry: false,
  });

  // Resolve this opening's request before the picker captures its choices for swap and undo.
  if (preview.isPending || (preview.isFetching && !preview.isFetchedAfterMount)) {
    return <p role="status">Loading preview…</p>;
  }
  if (preview.isLoadingError) {
    return (
      <div className="ui-demo-row">
        <p role="alert">Preview unavailable.</p>
        <GlassButton onClick={() => void preview.refetch()}>Retry</GlassButton>
      </div>
    );
  }
  return <PickerExample kind={kind} options={preview.data} />;
}

function PickerExample({ kind, options }: { kind: Kind; options: readonly EditorPickerAsset[] }) {
  // Keep the choices used by swap and undo stable until the preview is closed.
  const [assets] = useState(options);
  const [history, setHistory] = useState<EditorAssetSelection[]>([]);
  const example = examples[kind];
  const initial = assets.find((asset) => asset.clip === example.initialClip) ?? assets[0]!;
  return (
    <div className="ui-demo-editor-picker">
      <EditorPicker
        title={example.title}
        kind={kind}
        assets={assets}
        current={history.at(-1) ?? initial}
        addDisabled
        onAdd={() => undefined}
        onUndo={() => setHistory((previous) => previous.slice(0, -1))}
        onSwap={(value) => setHistory((previous) => [...previous, value])}
      />
    </div>
  );
}
