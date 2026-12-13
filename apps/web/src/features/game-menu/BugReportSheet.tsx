import { useRef, type ComponentProps } from 'react';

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
      backdropClassName="play-bug-scrim"
      onClose={back}
      gameOverlay
      renderHeading={(title, id) => (
        <header className="play-bug-heading">
          <span className="ogm-glass-orb ogm-size-sm play-bug-mark" aria-hidden="true">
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
          <GlassOrb size="sm" aria-label="Cancel" onClick={back}>
            <Icon name="close" />
          </GlassOrb>
        </header>
      )}
    >
      <PlayBugReportForm {...props} dismissedRef={dismissed} />
    </GlassDialog>
  );
}
