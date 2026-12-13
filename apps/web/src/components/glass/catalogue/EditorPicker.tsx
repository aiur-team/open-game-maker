import { useEffect, useRef, useState } from 'react';
import { GlassButton, GlassPane } from '../Glass';
import { AnimationPreview } from './AnimationPreview';
import { AudioPreview } from './AudioPreview';
import { PreviewIcon } from './PreviewIcon';
import './editor-picker.css';

export type EditorPickerAsset = {
  id: string;
  title: string;
  source: string;
  pack: string;
  license: string;
  duration: number;
  thumb?: string;
  clip?: string;
  resources?: readonly { path: string; url: string }[];
};
export type EditorAssetSelection = { id: string; clip?: string };
const sameSelection = (a: EditorAssetSelection, b: EditorAssetSelection) => a.id === b.id && a.clip === b.clip;

/** A game supplies its compatible allowlisted assets and persists the chosen ID through its editor. */
export function EditorPicker({
  title,
  kind,
  assets,
  current,
  onAdd,
  addDisabled = false,
  onUndo,
  onSwap,
  rigSource,
  rigResources,
  mannequin,
}: {
  title: string;
  kind: 'animation' | 'music' | 'sfx';
  assets: readonly EditorPickerAsset[];
  current: EditorAssetSelection;
  onAdd(): void;
  addDisabled?: boolean;
  onUndo(): void;
  onSwap(selection: EditorAssetSelection): void;
  rigSource?: string;
  rigResources?: readonly { path: string; url: string }[];
  mannequin?: boolean;
}) {
  const [selectedId, setSelectedId] = useState<EditorAssetSelection>(current);
  const [compare, setCompare] = useState(false);
  const paneRef = useRef<HTMLDivElement>(null);
  useEffect(() => setSelectedId({ id: current.id, clip: current.clip }), [current.id, current.clip]);
  const currentAsset = assets.find((asset) => sameSelection(asset, current));
  const selected = assets.find((asset) => sameSelection(asset, selectedId)) ?? currentAsset;
  const canSwap = selected !== undefined && !sameSelection(selected, current);
  const clips = assets
    .filter((asset) => asset.clip)
    .sort((a, b) => Number(sameSelection(b, current)) - Number(sameSelection(a, current)));
  const track = (asset: EditorPickerAsset, note?: string) => ({
    url: asset.source,
    title: asset.title,
    pack: asset.pack,
    license: asset.license,
    duration: asset.duration,
    ...(note ? { note } : {}),
  });
  const tracks: [] | [ReturnType<typeof track>] | [ReturnType<typeof track>, ReturnType<typeof track>] = currentAsset
    ? canSwap
      ? [track(currentAsset, 'now'), track(selected)]
      : [track(currentAsset, 'now')]
    : selected
      ? [track(selected)]
      : [];

  return (
    <GlassPane ref={paneRef} strong className="ogm-editor-picker" role="group" aria-label={title} tabIndex={-1}>
      <header className="ogm-editor-picker-header">
        <h2>{title}</h2>
        {kind === 'animation' && clips.length > 1 && (
          <GlassButton
            embedded
            aria-label={compare ? 'Close compare' : 'Compare with now'}
            aria-pressed={compare}
            onClick={() => setCompare(!compare)}
          >
            <PreviewIcon name="compare" />
          </GlassButton>
        )}
        <GlassButton embedded aria-label="Add from the catalogue" disabled={addDisabled} onClick={onAdd}>
          <PreviewIcon name="add" />
        </GlassButton>
      </header>
      {kind === 'animation' && clips.length > 0 ? (
        <AnimationPreview
          key={`${current.id}:${current.clip ?? ''}`}
          source={clips[0]!.source}
          defaultRigSource={rigSource}
          rigResources={rigResources}
          mannequin={mannequin}
          compact={!compare}
          compare={compare}
          onCompareChange={setCompare}
          clips={clips.map((asset) => ({
            name: asset.clip!,
            duration_s: asset.duration,
            thumb: asset.thumb,
            source: asset.source,
            resources: asset.resources,
            ...(sameSelection(asset, current) ? { note: 'Now' } : {}),
          }))}
          onClipSelect={(index) => setSelectedId({ id: clips[index]!.id, clip: clips[index]!.clip })}
        />
      ) : kind !== 'animation' ? (
        <AudioPreview
          compact
          tracks={tracks}
          autoPlay={canSwap && (currentAsset ? true : 'first')}
          candidates={assets.map((asset) => track(asset))}
          onChoose={(candidate, trigger) => {
            const asset = assets.find((item) => item.source === candidate.url);
            if (!asset) return;
            // The candidate's Play button disappears when its track joins the preview.
            if (trigger === document.activeElement) paneRef.current?.focus({ preventScroll: true });
            setSelectedId({ id: asset.id, clip: asset.clip });
          }}
        />
      ) : null}
      <footer className="ogm-editor-picker-actions">
        <GlassButton aria-label="Undo" onClick={onUndo}>
          <PreviewIcon name="undo" />
        </GlassButton>
        <GlassButton
          tone="info"
          aria-label={selected ? `Swap to ${selected.title}` : 'Swap'}
          disabled={!canSwap}
          onClick={() => selected && onSwap({ id: selected.id, ...(selected.clip ? { clip: selected.clip } : {}) })}
        >
          <PreviewIcon name="check" />
        </GlassButton>
      </footer>
    </GlassPane>
  );
}
