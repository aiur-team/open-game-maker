import { useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';

import { sendReport } from '../bug-report';
import { BugComposer } from '../game-menu/BugComposer';
import { MenuPanel } from '../game-menu/family/MenuPanel';
import { moveMenuFocus } from '../game-menu/family/menu-focus';
import { ExportSheet } from './ExportSheet';

type Props = Omit<ComponentProps<typeof ExportSheet>, 'onBack' | 'onClose' | 'onReport'> & { onClose(): void };

export function GameExportDialog({ onClose, onAskAgent, ...game }: Props) {
  const [reporting, setReporting] = useState(false);
  const reportBack = useRef<HTMLButtonElement>(null);
  return createPortal(
    <div className="ogm-glass-scrim handheld-export-overlay">
      {reporting ? (
        <MenuPanel
          label="File a bug"
          title="File a bug"
          bare
          onKeyDown={(event) => {
            if (event.key !== 'Escape') {
              // The gamepad emits synthetic keys. Physical arrow keys still move the text caret.
              if (event.key === 'Tab' || !event.nativeEvent.isTrusted) moveMenuFocus(event);
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }}
        >
          <BugComposer
            backRef={reportBack}
            onBack={onClose}
            fileBug={async (text, _log, attempt) => {
              reportBack.current?.focus({ preventScroll: true });
              await sendReport({
                text,
                requestKey: `bug-${attempt}`,
                skipRepair: true,
                omitError: true,
                context: { gameId: game.gameId, buildHash: game.buildId },
              });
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
