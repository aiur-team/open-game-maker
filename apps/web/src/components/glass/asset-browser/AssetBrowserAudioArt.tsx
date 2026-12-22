import './asset-browser-audio-art.css';

const colors = 6;
const designs = 5;
const turns = 4;

/** Stands in for album art that is missing. The same key always gives the same art, so an album and its tracks match. */
export function AssetBrowserAudioArt({ artKey }: { artKey: string }) {
  let hash = 7;
  for (const character of artKey) hash = (hash * 31 + character.codePointAt(0)!) % 1_000_003;
  return (
    <span
      className="catalogue-image-fallback asset-browser-audio-art"
      data-color={hash % colors}
      data-design={Math.floor(hash / colors) % designs}
      data-turn={Math.floor(hash / (colors * designs)) % turns}
      aria-hidden="true"
    />
  );
}
