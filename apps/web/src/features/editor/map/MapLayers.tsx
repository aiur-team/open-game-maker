import type { SceneDoc } from '@ogm/contracts/browser';

import { Icon } from '../../../components/Icon';
import { GlassMenuItem } from '../../../components/glass';

export const layerName = (id: string) => {
  const words = id.replace(/-(\d+)$/, ' $1');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The scene's layers, top one first. A hidden one is out of the way of the creator only. */
export function MapLayers({
  doc,
  hidden,
  onHide,
}: {
  doc: SceneDoc;
  hidden: ReadonlySet<string>;
  onHide(hidden: ReadonlySet<string>): void;
}) {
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
