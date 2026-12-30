import { useEffect, useRef, useState } from 'react';

import type { SceneDoc } from '@ogm/contracts/browser';

import { Icon } from '../../../components/Icon';
import { GlassMenuItem, GlassOrb, GlassPane } from '../../../components/glass';
import { selectPieces } from './open-map';

export const layerName = (id: string) => {
  const words = id.replace(/-(\d+)$/, ' $1');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

type Layers = {
  doc: SceneDoc;
  hidden: ReadonlySet<string>;
  onHide(hidden: ReadonlySet<string>): void;
};

/** The layers under a button beside Save, until the creator presses something else. */
export function LayersButton(layers: Layers) {
  const [open, setOpen] = useState(false);
  const around = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = ({ target }: Event) => {
      if (!around.current?.contains(target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);
  return (
    <div ref={around}>
      <GlassPane strong className="map-pill">
        <GlassOrb
          material="canvas"
          aria-label="Layers"
          pressed={open}
          onClick={() => {
            setOpen(!open);
            /* The handles of a selected piece would lie over the list, and its layer may go. */
            selectPieces([]);
          }}
        >
          <Icon name="layers" size={20} />
        </GlassOrb>
      </GlassPane>
      {open ? (
        <GlassPane strong className="map-shell-layers">
          <MapLayers {...layers} />
        </GlassPane>
      ) : null}
    </div>
  );
}

/** The scene's layers, top one first. A hidden one is out of the way of the creator only. */
export function MapLayers({ doc, hidden, onHide }: Layers) {
  return (
    <ul className="map-layers" aria-label="Layers">
      {Object.entries(doc.layers)
        .filter(([, layer]) => layer.kind === 'tiles' || layer.kind === 'objects')
        .sort(([, a], [, b]) => b.order - a.order)
        .map(([id]) => (
          <li key={id}>
            <GlassMenuItem
              aria-pressed={!hidden.has(id)}
              onClick={() => {
                const next = new Set(hidden);
                if (!next.delete(id)) next.add(id);
                onHide(next);
              }}
            >
              <Icon name={hidden.has(id) ? 'eyeOff' : 'eye'} />
              {layerName(id)}
            </GlassMenuItem>
          </li>
        ))}
    </ul>
  );
}
