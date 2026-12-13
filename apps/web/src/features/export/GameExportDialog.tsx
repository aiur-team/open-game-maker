import { useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';

import { lastReportError, sendReport } from '../bug-report';
import { BugComposer } from '../game-menu/BugComposer';
import { MenuPanel } from '../game-menu/family/MenuPanel';
import { ExportSheet } from './ExportSheet';

type Props = Omit<ComponentProps<typeof ExportSheet>, 'onBack' | 'onClose' | 'onReport'> & { onClose(): void };

export function GameExportDialog({ onClose, onAskAgent, ...game }: Props) {
  const [reporting, setReporting] = useState(false);
  return createPortal(
    <div className="ogm-glass-scrim handheld-export-overlay">
      {reporting ? (
        <MenuPanel
          label="File a bug"
          title="File a bug"
          bare
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }}
        >
          <BugComposer
            log={`Handheld export, build ${game.buildId}`}
            onBack={onClose}
            fileBug={async (text, log, attempt) => {
              await sendReport(
                { text: `${text}\n\n${log}`, requestKey: `bug-${attempt}`, skipRepair: true },
                { context: { gameId: game.gameId, buildHash: game.buildId }, error: lastReportError() },
              );
              return {};
            }}
          />
        </MenuPanel>
      ) : (
        <ExportSheet
          {...game}
          onBack={onClose}
          onClose={onClose}
          onAskAgent={
            onAskAgent &&
            (() => {
              onClose();
              onAskAgent();
            })
          }
          onReport={() => setReporting(true)}
        />
      )}
    </div>,
    document.body,
  );
}
