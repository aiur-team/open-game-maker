import { useRef, useState, type ComponentProps } from 'react';

import type { GameMenuControls } from '../../app/GameMenu';
import { GlassDialog, GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { PlayBugReportForm } from './PlayBugReportForm';

export function BugReportSheet(props: ComponentProps<typeof PlayBugReportForm>) {
  const dismissed = useRef(false);
  const back = () => {
    dismissed.current = true;
    props.onBack();
  };
  return (
    <GlassDialog
      title="Report a bug"
      className="platform-pause-dialog play-bug-sheet"
      backdropClassName="ogm-scrim-behind ogm-scrim-screen play-bug-scrim"
      onClose={back}
      gameOverlay
      renderHeading={(title, id) => (
        <header className="play-bug-heading">
          <span className="ogm-glass-orb ogm-orb-canvas ogm-tone-glass ogm-size-sm play-bug-mark" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="7" y="8" width="10" height="12" rx="5" />
              <path d="M12 11v9M7 13H3M21 13h-4M7 18l-3 2M17 18l3 2M9.5 8a2.5 2.5 0 0 1 5 0" />
            </svg>
          </span>
          <h2 id={id}>{title}</h2>
          <GlassOrb material="canvas" size="sm" aria-label="Cancel" onClick={back}>
            <Icon name="canvasClose" size={18} />
          </GlassOrb>
        </header>
      )}
    >
      <PlayBugReportForm key={props.unsent?.scope} {...props} dismissedRef={dismissed} />
    </GlassDialog>
  );
}

/** The app menu opens Report a bug before the game is ready; it shows the same sheet as the pause menu (#3038). */
export function MenuBugReportSheet({ bug, onBack }: { bug: NonNullable<GameMenuControls['bug']>; onBack(): void }) {
  const [log] = useState(bug.readLog);
  const [errorCount] = useState(() => bug.errorCount?.() ?? 0);
  return (
    <BugReportSheet
      log={log}
      gameTitle={bug.gameTitle}
      version={bug.version}
      privateIssue={bug.privateIssue}
      errorCount={errorCount}
      dictationOwner={bug.dictationOwner}
      fileBug={bug.file}
      captureStills={bug.captureStills}
      captureReplay={bug.captureReplay}
      unsent={bug.unsent}
      onBack={onBack}
    />
  );
}
