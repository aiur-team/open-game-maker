import { useState } from 'react';

import { CatalogueChip, CatalogueTileFrame } from '../Catalogue';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassPane } from '../Glass';
import { GlassMenuItem } from '../GlassChrome';
import { BrowserImage, BrowserMosaic } from './AssetBrowserCards';
import type { AssetBrowserImage } from './types';
import './asset-browser.css';
import './asset-browser-scope.css';

/** Whether a game may use something, or must not. Without a choice, what it belongs to decides. */
export type CatalogueScopeState = 'included' | 'excluded';

const labelOf = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(', ');
const assetCount = (count: number) => `${count} asset${count === 1 ? '' : 's'}`;

/** Leaves out the images that do not load. */
function useImages(images: readonly AssetBrowserImage[]) {
  const [failed, setFailed] = useState<ReadonlySet<string>>();
  return {
    valid: images.filter(({ src }) => !failed?.has(src)),
    missing: (src: string) => setFailed((before) => new Set(before).add(src)),
  };
}

type ScopeTile = {
  title: string;
  subtitle: string;
  description: string;
  images: readonly AssetBrowserImage[];
  state?: CatalogueScopeState;
};

function ScopeTile({ title, subtitle, description, images, state, onClick }: ScopeTile & { onClick(): void }) {
  const { valid, missing } = useImages(images);
  const image = valid[0];
  return (
    <CatalogueTileFrame
      className="catalogue-scope-tile"
      title={title}
      subtitle={subtitle}
      aria-label={labelOf(title, description, state)}
      aria-pressed={state === 'included'}
      data-scope-state={state}
      onClick={onClick}
      media={
        <>
          {valid.length > 1 ? (
            <BrowserMosaic images={valid} onError={missing} />
          ) : (
            <BrowserImage image={image} icon="pack" onError={image && (() => missing(image.src))} />
          )}
          <span className="catalogue-scope-marker" aria-hidden="true">
            <CatalogueIcon name={state === 'excluded' ? 'minus' : 'check'} size={16} />
          </span>
        </>
      }
    />
  );
}

/** The artists or styles that a game draws from, each shown by its own artwork. */
export function CatalogueScopeTiles({
  tiles,
  onToggle,
}: {
  tiles: readonly (ScopeTile & { id: string })[];
  onToggle(id: string): void;
}) {
  return (
    <ul className="asset-browser-grid catalogue-scope-tiles">
      {tiles.map(({ id, ...tile }) => (
        <li key={id}>
          <ScopeTile {...tile} onClick={() => onToggle(id)} />
        </li>
      ))}
    </ul>
  );
}

type ScopePart = { id: string; label: string; assets: number; state?: CatalogueScopeState };
type ScopePack = {
  id: string;
  title: string;
  assets: number;
  image?: string;
  /** The game may use it, by its own choice or that of its artist or style. */
  inScope: boolean;
  state?: CatalogueScopeState;
  parts: readonly ScopePart[];
};

function ScopePackRow({ pack, onClick }: { pack: ScopePack; onClick(): void }) {
  const { title, assets, image, inScope, state } = pack;
  const { valid, missing } = useImages(image ? [{ src: image }] : []);
  return (
    <GlassMenuItem
      className="catalogue-scope-pack-row"
      aria-pressed={state === 'included'}
      aria-label={labelOf(title, assetCount(assets), inScope && 'in scope', state)}
      onClick={onClick}
    >
      <span className="catalogue-scope-pack-art">
        <BrowserImage image={valid[0]} icon="pack" onError={() => image && missing(image)} />
      </span>
      <span className="catalogue-scope-pack-name">{title}</span>
      <span className="catalogue-scope-count">{assets}</span>
      {state && <CatalogueIcon size={18} name={state === 'included' ? 'check' : 'close'} />}
    </GlassMenuItem>
  );
}

/** Packs to include or exclude one by one, each with the parts it comes in. */
export function CatalogueScopePacks({
  packs,
  onToggle,
  onTogglePart,
}: {
  packs: readonly ScopePack[];
  onToggle(id: string): void;
  onTogglePart(id: string): void;
}) {
  return (
    <ul className="catalogue-scope-packs">
      {packs.map((pack) => (
        <li key={pack.id}>
          <GlassPane className="catalogue-scope-pack" data-in-scope={pack.inScope || undefined}>
            <ScopePackRow pack={pack} onClick={() => onToggle(pack.id)} />
            {pack.parts.length > 0 && (
              <div className="catalogue-scope-parts">
                {pack.parts.map(({ id, label, assets, state }) => (
                  <CatalogueChip
                    key={id}
                    selected={state === 'included'}
                    data-scope-state={state}
                    aria-label={labelOf(label, assetCount(assets), state)}
                    onClick={() => onTogglePart(id)}
                  >
                    {state && <CatalogueIcon size={16} name={state === 'included' ? 'check' : 'close'} />}
                    {label}
                    <span className="catalogue-scope-count">{assets}</span>
                  </CatalogueChip>
                ))}
              </div>
            )}
          </GlassPane>
        </li>
      ))}
    </ul>
  );
}
