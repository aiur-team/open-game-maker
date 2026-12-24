import { apiMediaProps } from '../../lib/api/origin';
import { useState } from 'react';
import { AssetBrowserArt } from './asset-browser/AssetBrowserArt';
import type { AssetBrowserItem } from './asset-browser/types';
import './glass-asset-flag.css';

type FlagGame = { id: string; title: string; image: string; comingSoonLogo?: boolean };
type Props = {
  asset: AssetBrowserItem;
  games: FlagGame[];
  note: string;
  pending?: boolean;
  attached?: boolean;
  dictating?: boolean;
  /** Hides the dictate button where the browser cannot transcribe. */
  canDictate?: boolean;
  onNoteChange(note: string): void;
  onClose(): void;
  onAttach(): void;
  onDictate(): void;
  onSend(gameId: string, note: string): void;
};

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** The catalogue's reusable useful-for-a-game sheet. Delivery is owned by the caller. */
export function GlassAssetFlag({
  asset,
  games,
  note,
  pending = false,
  attached = false,
  dictating = false,
  canDictate = true,
  onNoteChange,
  onClose,
  onAttach,
  onDictate,
  onSend,
}: Props) {
  const [selected, setSelected] = useState<string>();
  const game = games.find((item) => item.id === selected);
  return (
    <section className="ogm-asset-flag" aria-label="Useful for a game">
      <div className="ogm-asset-flag-handle" aria-hidden="true" />
      <div className="ogm-asset-flag-header">
        <AssetBrowserArt item={asset} />
        <div className="ogm-asset-flag-heading">
          <div className="ogm-asset-flag-title">{asset.name}</div>
          <div className="ogm-asset-flag-pack">{asset.pack}</div>
        </div>
        <button type="button" className="ogm-asset-flag-button" aria-label="Close" onClick={onClose}>
          <Icon>
            <path d="M6 6l12 12M18 6L6 18" />
          </Icon>
        </button>
      </div>
      <div className="ogm-asset-flag-games">
        {games.map((item) => (
          <button
            type="button"
            className="ogm-asset-flag-game"
            key={item.id}
            aria-label={item.title}
            aria-pressed={selected === item.id}
            onClick={() => setSelected(item.id)}
          >
            {item.image && (
              <img {...apiMediaProps(item.image)} data-coming-soon-logo={item.comingSoonLogo || undefined} alt="" />
            )}
            <span className="ogm-asset-flag-shade" />
            <span className="ogm-asset-flag-name">{item.title}</span>
            {selected === item.id && (
              <span className="ogm-asset-flag-check">
                <Icon>
                  <path d="M5 12.5l4.5 4.5L19 7" />
                </Icon>
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="ogm-asset-flag-composer">
        <textarea aria-label="Note" value={note} onChange={(event) => onNoteChange(event.target.value)} />
        <div className="ogm-asset-flag-actions">
          <button
            type="button"
            className="ogm-asset-flag-button ogm-asset-flag-attach"
            aria-label="Attach"
            aria-pressed={attached}
            onClick={onAttach}
          >
            <Icon>
              <path d="M12 5v14M5 12h14" />
            </Icon>
          </button>
          <span />
          {canDictate && (
            <button
              type="button"
              className="ogm-asset-flag-button"
              aria-label="Dictate"
              aria-pressed={dictating}
              onClick={onDictate}
            >
              <Icon>
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </Icon>
            </button>
          )}
          <button
            type="button"
            className="ogm-asset-flag-button ogm-asset-flag-send"
            aria-label={game ? `Send to ${game.title}'s agent` : 'Send'}
            disabled={!game || !note.trim() || pending}
            onClick={() => game && onSend(game.id, note)}
          >
            <Icon>
              <path d="M12 19V5M6 11l6-6 6 6" />
            </Icon>
          </button>
        </div>
      </div>
    </section>
  );
}
