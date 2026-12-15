import { useEffect, useId, useRef, useState } from 'react';

import { GlassButton, GlassOption, GlassOrb, GlassRow, GlassSheet, GlassStatus } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { moveMenuFocus } from '../game-menu/family/menu-focus';
import { deckExportDevices } from './DeckExportIcons';
import { DECK_INSTALLER_NAME, downloadDeckInstaller } from './downloadDeckInstaller';
import desktopMode from './art/desktop-mode.svg';
import openInstaller from './art/open-installer.svg';
import gamingMode from './art/gaming-mode.svg';
import './deck-export.css';

const guide = [
  { label: 'Desktop Mode', picture: desktopMode },
  { label: 'Open the installer', picture: openInstaller },
  { label: 'Back to Gaming Mode', picture: gamingMode },
];

type Download = { status: 'picker' | 'loading' | 'failed' } | { status: 'done'; bytes: number };

function DeckInstallGuide({ bytes }: { bytes: number }) {
  const size = bytes < 1024 ? `${bytes} B` : `${Math.round((bytes / 1024) * 10) / 10} KB`;
  return (
    <>
      <GlassRow material="card" className="deck-export-file">
        <svg
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 3h8l4 4v14H6z" />
          <path d="M9 13h6M9 17h4" />
        </svg>
        <div className="deck-export-file-info">
          <div className="deck-export-file-name">{DECK_INSTALLER_NAME}</div>
          <div className="deck-export-file-size">{size}</div>
        </div>
      </GlassRow>
      <ol className="deck-export-guide" role="list">
        {guide.map(({ label, picture }, index) => (
          <li key={label}>
            <GlassRow material="card" className="deck-export-step">
              <div className="deck-export-picture">
                <img src={picture} alt="" width="132" height="88" />
                <span className="deck-export-number" aria-hidden="true">
                  {index + 1}
                </span>
              </div>
              <span>{label}</span>
            </GlassRow>
          </li>
        ))}
      </ol>
    </>
  );
}

export function DeckExportSheet({
  onBack,
  onClose,
  onReport,
  resumeDisabled,
}: {
  onBack(): void;
  onClose(): void;
  onReport?(): void;
  resumeDisabled: boolean;
}) {
  const titleId = useId();
  const [download, setDownload] = useState<Download>({ status: 'picker' });
  const backRef = useRef<HTMLButtonElement>(null);
  const deckRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const requestRef = useRef<AbortController>(null);
  const done = download.status === 'done';
  const loading = download.status === 'loading';
  useEffect(() => {
    const target = loading || (done && resumeDisabled) ? backRef : done ? doneRef : deckRef;
    target.current?.focus();
  }, [done, loading, resumeDisabled]);
  useEffect(() => () => requestRef.current?.abort(), []);

  const back = () => {
    if (done) setDownload({ status: 'picker' });
    else onBack();
  };

  async function selectDeck() {
    if (requestRef.current) return;
    const request = new AbortController();
    requestRef.current = request;
    setDownload({ status: 'loading' });
    try {
      const bytes = await downloadDeckInstaller(request.signal);
      if (!request.signal.aborted) setDownload({ status: 'done', bytes });
    } catch {
      if (!request.signal.aborted) setDownload({ status: 'failed' });
    } finally {
      requestRef.current = null;
    }
  }

  return (
    <GlassSheet
      className="mf platform-pause-dialog deck-export-sheet"
      modalTitleId={titleId}
      data-studio-menu-boundary
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          back();
        } else {
          moveMenuFocus(event, true);
        }
      }}
    >
      <header className="deck-export-header">
        <GlassOrb ref={backRef} aria-label="Back" size="sm" onClick={back}>
          <Icon name="caretLeft" />
        </GlassOrb>
        <h2 id={titleId}>Play on a handheld</h2>
        <GlassOrb aria-label="Close" size="sm" onClick={onClose} disabled={resumeDisabled}>
          <Icon name="close" />
        </GlassOrb>
      </header>

      <div
        className="deck-export-body"
        role={done ? 'region' : undefined}
        aria-label={done ? 'Installation instructions' : undefined}
        tabIndex={done ? 0 : undefined}
      >
        {download.status === 'done' ? (
          <DeckInstallGuide bytes={download.bytes} />
        ) : (
          <>
            <div className="deck-export-devices" role="group" aria-label="Device">
              {deckExportDevices.map(({ label, icon, soon }) => {
                const isDeck = label === 'Steam Deck';
                return (
                  <GlassOption
                    key={label}
                    ref={isDeck ? deckRef : undefined}
                    label={label}
                    material="device"
                    accent="go"
                    icon={icon}
                    disabled={!isDeck || loading}
                    badge={soon ? <GlassStatus tone="wait">Soon</GlassStatus> : undefined}
                    onClick={isDeck ? () => void selectDeck() : undefined}
                  />
                );
              })}
            </div>
            {loading && <p role="status">Downloading the installer…</p>}
            {download.status === 'failed' && (
              <div className="deck-export-error">
                <p role="alert">Couldn’t download the installer. Select Steam Deck to try again.</p>
                {onReport && <GlassButton onClick={onReport}>Report a bug</GlassButton>}
              </div>
            )}
          </>
        )}
      </div>

      {done && (
        <footer className="deck-export-footer">
          <GlassButton ref={doneRef} tone="go" size="sheet" block onClick={onClose} disabled={resumeDisabled}>
            Done
          </GlassButton>
        </footer>
      )}
    </GlassSheet>
  );
}
