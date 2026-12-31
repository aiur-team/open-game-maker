import { useState, type ReactNode, type Ref } from 'react';

import type { PlayerSettings } from '@ogm/contracts/browser';

import { GlassButton, GlassEditButton, GlassOrb, GlassPlayIcon } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { LeaveGameButton } from './LeaveGameButton';
import { SoundBlock } from './Sound';

/**
 * The play menu's root (ticket 2155): Resume, Restart and Leave are direct; Sound, Edit (editors only), the bug report
 * and More are quiet circles under them. `data-part` names are the ones `gm design parity` measures.
 */
export function PlayRoot({
  note,
  vote,
  countdown,
  settings,
  onSettings,
  resumeRef,
  moreRef,
  resumeDisabled,
  editDisabled,
  onResume,
  onRestart,
  onLeave,
  onEdit,
  onBug,
  onMore,
}: {
  note?: string;
  /** Whether the match goes on without a missing player, or the way back in after a sign-in ended. */
  vote?: ReactNode;
  countdown?: number;
  settings: PlayerSettings;
  onSettings(patch: Partial<PlayerSettings>): void;
  resumeRef: Ref<HTMLButtonElement>;
  moreRef: Ref<HTMLButtonElement>;
  resumeDisabled?: boolean;
  /** A text says when it works again, for a screen reader. */
  editDisabled?: boolean | string;
  onResume(): void;
  onRestart?(): void;
  onLeave?(): void;
  onEdit?(): void;
  onBug?(): void;
  onMore(): void;
}) {
  const [soundOpen, setSoundOpen] = useState(false);
  return (
    <>
      {note ? <p className="mf-note">{note}</p> : null}
      {vote}
      {countdown !== undefined ? (
        <p className="mf-note" aria-live="polite">
          {countdown}
        </p>
      ) : null}
      <div className="mf-pair">
        {/* The approved board (PauseMenu) shows only the triangle, at the leave door's size (Kevin 12-23). */}
        <GlassButton
          ref={resumeRef}
          className="ogm-glass-play"
          tone="go"
          size="lg"
          block
          aria-label="Resume"
          data-part="resume"
          disabled={countdown !== undefined || resumeDisabled}
          onClick={onResume}
        >
          <GlassPlayIcon />
        </GlassButton>
        {onLeave ? <LeaveGameButton onClick={onLeave} /> : null}
      </div>
      {onRestart ? (
        <GlassButton block data-part="restart" onClick={onRestart}>
          <Icon name="replay" />
          Restart
        </GlassButton>
      ) : null}
      <div className="mf-quiet">
        <GlassOrb
          aria-label="Sound"
          aria-expanded={soundOpen}
          data-part="sound"
          onClick={() => setSoundOpen((open) => !open)}
        >
          <Icon name={settings.mute ? 'volumeOff' : 'volume'} />
        </GlassOrb>
        {onEdit ? (
          <GlassEditButton
            aria-label={typeof editDisabled === 'string' ? `Edit, ${editDisabled}` : undefined}
            disabled={Boolean(editDisabled)}
            onClick={onEdit}
          />
        ) : null}
        {onBug ? (
          <GlassOrb aria-label="Report a bug" onClick={onBug}>
            <Icon name="bug" />
          </GlassOrb>
        ) : null}
        <GlassOrb ref={moreRef} aria-label="More" onClick={onMore}>
          <Icon name="more" />
        </GlassOrb>
      </div>
      <SoundBlock
        open={soundOpen}
        sliders={[
          {
            label: 'Music',
            icon: 'rhythm',
            value: settings.musicVolume ?? 1,
            onChange: (musicVolume) => onSettings({ musicVolume }),
          },
          {
            label: 'Game effects',
            icon: 'volume',
            value: settings.volume,
            onChange: (volume) => onSettings({ volume }),
          },
        ]}
        muted={settings.mute}
        onMute={(mute) => onSettings({ mute })}
        haptics={settings.haptics ?? true}
        onHaptics={(haptics) => onSettings({ haptics })}
      />
    </>
  );
}
