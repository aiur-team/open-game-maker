import type { MouseEventHandler, ReactNode, Ref } from 'react';
import { GlassOrb } from './Glass';
import { GlassActivityBanner } from './GlassChrome';
import { GlassSegmented } from './GlassForms';
import './glass-editor-chrome.css';

type EditorMode = 'play' | 'edit';

function ModeIcon({ mode }: { mode: EditorMode }) {
  return mode === 'play' ? (
    <svg viewBox="1.5 0 24 24" aria-hidden="true">
      <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
    </svg>
  ) : (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 20h4L19 9l-4-4L4 16z" />
    </svg>
  );
}

const modes = [
  { value: 'play', ariaLabel: 'Play', label: <ModeIcon mode="play" /> },
  { value: 'edit', ariaLabel: 'Edit', label: <ModeIcon mode="edit" /> },
] as const;

export function GlassEditorTopBar({
  mode,
  onModeChange,
  modeDisabled,
  onBack,
  resources,
  onMenu,
  menuOpen,
  menuRef,
  attentionCount = 0,
  title,
  className,
}: {
  mode: EditorMode;
  onModeChange(mode: EditorMode): void;
  modeDisabled?: boolean;
  onBack(): void;
  resources: ReactNode;
  onMenu: MouseEventHandler<HTMLButtonElement>;
  menuOpen?: boolean;
  menuRef?: Ref<HTMLButtonElement>;
  attentionCount?: number;
  title?: string;
  className?: string;
}) {
  const nextMode = mode === 'edit' ? 'play' : 'edit';
  const needsAttention = attentionCount > 0;
  return (
    <div className={className ? `ogm-editor-top-bar ${className}` : 'ogm-editor-top-bar'}>
      <GlassOrb className="ogm-editor-back" aria-label="Back to games" onClick={onBack}>
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M15 5l-7 7 7 7" />
        </svg>
      </GlassOrb>
      <GlassSegmented
        label="Mode"
        value={mode}
        options={modes}
        disabled={modeDisabled}
        onValueChange={(value) => {
          if (value === nextMode) onModeChange(nextMode);
        }}
      />
      <GlassOrb
        size="sm"
        tone={nextMode === 'play' ? 'go' : 'create'}
        className="ogm-editor-compact-mode"
        aria-label={nextMode === 'play' ? 'Play' : 'Edit'}
        disabled={modeDisabled}
        onClick={() => onModeChange(nextMode)}
      >
        <ModeIcon mode={nextMode} />
      </GlassOrb>
      {title && <span className="ogm-editor-title">{title}</span>}
      <div className="ogm-editor-corner">
        {resources}
        <GlassOrb
          className="ogm-editor-menu"
          ref={menuRef}
          aria-label={needsAttention ? `Menu, ${attentionCount} needs you` : 'Menu'}
          aria-expanded={menuOpen}
          aria-controls="studio-menu-panel"
          badge={needsAttention ? attentionCount : undefined}
          onClick={onMenu}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </GlassOrb>
      </div>
    </div>
  );
}

export function GlassEditorActivityBanner({
  count,
  onOpen,
  className,
}: {
  count: number;
  onOpen(): void;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <GlassActivityBanner
      className={className}
      onClick={onOpen}
      endIcon={
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M9 5l7 7-7 7" />
        </svg>
      }
    >
      {count} {count === 1 ? 'agent' : 'agents'} working on this game
    </GlassActivityBanner>
  );
}
