import { useSyncExternalStore, type KeyboardEvent } from 'react';
import { useFocusable } from '../../lib/input';
import { GlassOrb } from './Glass';
import { GlassSegmented } from './GlassForms';
import './glass-editor-mode.css';

type EditorMode = 'play' | 'edit';
const compactQuery = '(orientation: landscape) and (max-height: 500px)';
const labels = { play: 'Play', edit: 'Edit' } as const;

function compactMode() {
  return typeof window.matchMedia === 'function' && window.matchMedia(compactQuery).matches;
}

function subscribeToCompactMode(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const viewport = window.matchMedia(compactQuery);
  viewport.addEventListener('change', onChange);
  return () => viewport.removeEventListener('change', onChange);
}

function activateOnEnter(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'Enter' || !(event.target instanceof HTMLButtonElement) || event.target.disabled) return;
  // Spatial navigation consumes Enter at the window, including Enter sent by the gamepad.
  event.preventDefault();
  event.stopPropagation();
  event.target.click();
}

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

export function GlassEditorMode({
  mode,
  disabled,
  onModeChange,
}: {
  mode: EditorMode;
  disabled?: boolean;
  onModeChange(mode: EditorMode): void;
}) {
  const compact = useSyncExternalStore(subscribeToCompactMode, compactMode, () => false);
  const nextMode = mode === 'play' ? 'edit' : 'play';
  const play = useFocusable({ focusable: !compact && !disabled });
  const edit = useFocusable({ focusable: !compact && !disabled });
  const compactAction = useFocusable({ focusable: compact && !disabled });
  if (compact) {
    return (
      <div className="ogm-glass-editor-mode" role="group" aria-label="Mode" onKeyDown={activateOnEnter}>
        <GlassOrb
          ref={compactAction.ref}
          className="ogm-glass-editor-mode-compact"
          aria-label={labels[nextMode]}
          size="sm"
          tone={nextMode === 'play' ? 'go' : 'create'}
          disabled={disabled}
          onClick={() => onModeChange(nextMode)}
        >
          <ModeIcon mode={nextMode} />
        </GlassOrb>
      </div>
    );
  }
  return (
    <div className="ogm-glass-editor-mode" onKeyDown={activateOnEnter}>
      <GlassSegmented
        label="Mode"
        value={mode}
        options={[
          { value: 'play', ariaLabel: labels.play, label: <ModeIcon mode="play" />, ref: play.ref },
          { value: 'edit', ariaLabel: labels.edit, label: <ModeIcon mode="edit" />, ref: edit.ref },
        ]}
        disabled={disabled}
        onValueChange={(value) => {
          if (value === nextMode) onModeChange(nextMode);
        }}
      />
    </div>
  );
}
