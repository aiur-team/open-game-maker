import type { CSSProperties } from 'react';

import './asset-browser-audio-art.css';

const designs = ['rings', 'rays', 'bands', 'moons', 'dots'];
const gradients = 12;

/** Stands in for album art that is missing. The same key always gives the same art, so an album and its tracks match. */
export function AssetBrowserAudioArt({ artKey }: { artKey: string }) {
  let hash = 7;
  for (const character of artKey) hash = (hash * 31 + character.codePointAt(0)!) % 1_000_003;
  const design = designs[Math.floor(hash / gradients) % designs.length];
  const art = `var(--ogm-audio-art-${design}), var(--ogm-audio-art-gradient-${hash % gradients})`;
  return (
    <span
      className="catalogue-image-fallback asset-browser-audio-art"
      style={{ '--asset-browser-art': art } as CSSProperties}
      aria-hidden="true"
    />
  );
}
