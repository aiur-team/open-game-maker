import { apiMediaProps } from '../../lib/api/origin';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import type { GameManifest } from '@ogm/contracts/browser';

import { GlassSegmented } from '../../components/glass';
import { FocusZone } from '../../lib/input';
import { EDITOR_FOCUS_ZONES } from './focus';
import { SceneryThumbnail } from './SceneryThumbnail';
import { TerrainThumbnail } from './TerrainThumbnail';
import { sceneryAsset } from './scenery-asset';

/** A touch drag carried from a palette piece onto the editor canvas; `entered` once the canvas has had its press. */
type CarriedPress = { pointerId: number; entered: boolean };

/**
 * A touch press stays with the palette piece it started on, so the editor canvas never sees the finger. While a piece is
 * carried over the canvas, the press is replayed there: the canvas shows its placement ghost under the finger and places
 * the piece where it is let go, as it does for a tap.
 */
function replayOnCanvas(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', from: PointerEvent) {
  document.querySelector('.editor-canvas-surface')?.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: from.clientX,
      clientY: from.clientY,
      pointerId: from.pointerId,
      pointerType: from.pointerType,
      isPrimary: from.isPrimary,
      button: from.button,
      buttons: from.buttons,
    }),
  );
}

/** Over the canvas, and not over the palette itself where it floats above the game. */
function overCanvas(event: PointerEvent, palette: Element | null): boolean {
  const canvas = document.querySelector('.editor-canvas-surface')?.getBoundingClientRect();
  const own = palette?.getBoundingClientRect();
  const inside = (box: DOMRect) =>
    event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
  return !!canvas && inside(canvas) && !(own && inside(own));
}

type PaletteProps = {
  palette: GameManifest['palette'];
  category?: string;
  title?: string;
  showTabs?: boolean;
  onCategory?(id: string): void;
  onPick(prefab: string): void;
  pickDisabledReason?(prefab: string): string | undefined;
  sceneryAssets?: readonly { id: string; sha256: string; url: string }[];
  buildPinnedAssets?: boolean;
};

export function Palette({
  palette,
  category,
  title,
  showTabs = true,
  onCategory,
  onPick,
  pickDisabledReason,
  sceneryAssets,
  buildPinnedAssets,
}: PaletteProps) {
  const [localCategory, setLocalCategory] = useState(palette.categories[0]?.id ?? '');
  const carried = useRef<CarriedPress | undefined>(undefined);
  const active = category ?? localCategory;
  useEffect(() => {
    if (!palette.categories.some((candidate) => candidate.id === active)) {
      setLocalCategory(palette.categories[0]?.id ?? '');
    }
  }, [active, palette.categories]);
  const chooseCategory = (id: string) => {
    setLocalCategory(id);
    onCategory?.(id);
  };

  const carry = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const press = carried.current;
    if (!press || press.pointerId !== event.pointerId) return;
    if (!press.entered) {
      if (!overCanvas(event.nativeEvent, event.currentTarget.closest('.editor-palette'))) return;
      press.entered = true;
      replayOnCanvas('pointerdown', event.nativeEvent);
      /* The canvas captures the press it was handed; keep the finger here so letting go over the palette puts it back. */
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* Pointer capture is optional in embedded and test browsers. */
      }
      return;
    }
    replayOnCanvas('pointermove', event.nativeEvent);
  };
  const release = (event: ReactPointerEvent<HTMLButtonElement>, type: 'pointerup' | 'pointercancel') => {
    const press = carried.current;
    if (!press || press.pointerId !== event.pointerId) return;
    carried.current = undefined;
    if (!press.entered) return;
    /* Let go back over the palette: the carried piece is put back, not placed under it. */
    replayOnCanvas(
      type === 'pointerup' && overCanvas(event.nativeEvent, event.currentTarget.closest('.editor-palette'))
        ? type
        : 'pointercancel',
      event.nativeEvent,
    );
  };

  return (
    <FocusZone id={EDITOR_FOCUS_ZONES.palette} className="editor-palette">
      {title ? <h2>{title}</h2> : null}
      {showTabs ? (
        <div className="palette-tabs">
          <GlassSegmented
            label="Palette"
            value={active ?? ''}
            options={palette.categories.map((candidate) => ({ value: candidate.id, label: candidate.label }))}
            onValueChange={chooseCategory}
          />
        </div>
      ) : null}
      <div className="palette-items">
        {palette.items
          .filter((item) => item.category === active)
          .map((item) => {
            const asset = sceneryAsset(item, sceneryAssets, buildPinnedAssets);
            const disabledReason = pickDisabledReason?.(item.prefab);
            return (
              <button
                className="palette-item tap-primary"
                type="button"
                key={item.prefab}
                aria-label={`${item.label}${item.madeByGameMaker ? ', Made by Game Maker' : ''}`}
                disabled={Boolean(disabledReason)}
                title={disabledReason ?? item.hint}
                onPointerDown={(event) => {
                  if (disabledReason) return;
                  onPick(item.prefab);
                  /* A mouse picks, then clicks the game; a finger stays captured by the piece it pressed, so the palette carries it. */
                  carried.current =
                    event.pointerType === 'mouse' ? undefined : { pointerId: event.pointerId, entered: false };
                }}
                onPointerMove={(event) => carry(event)}
                onPointerUp={(event) => release(event, 'pointerup')}
                onPointerCancel={(event) => release(event, 'pointercancel')}
                onClick={(event) => {
                  if (event.detail === 0) onPick(item.prefab);
                }}
              >
                {item.thumbnail ? (
                  <img {...apiMediaProps(item.thumbnail)} alt="" />
                ) : asset && /\.(png|jpe?g|webp)(?:\?|$)/i.test(asset.url) ? (
                  <img {...apiMediaProps(asset.url)} alt="" />
                ) : asset ? (
                  <SceneryThumbnail key={asset.url} url={asset.url} />
                ) : (
                  <TerrainThumbnail prefab={item.prefab} />
                )}

                <span>{item.label}</span>
                {item.madeByGameMaker ? <span className="made-by-gm">Made by Game Maker</span> : null}
              </button>
            );
          })}
      </div>
    </FocusZone>
  );
}
