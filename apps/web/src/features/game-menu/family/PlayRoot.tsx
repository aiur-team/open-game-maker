import { useState, type Ref } from 'react';

import type { PlayerSettings } from '@ogm/contracts/browser';

import { GlassButton, GlassOrb } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { SoundBlock } from './Sound';

/**
 * The play menu's root (ticket 2155): Resume, Restart and Leave are direct; Sound, Edit (editors only), the bug report
 * and More are quiet circles under them. `data-part` names are the ones `gm design parity` measures.
 */
export function PlayRoot({
  pauseName,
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
  pauseName?: string;
  countdown?: number;
  settings: PlayerSettings;
  onSettings(patch: Partial<PlayerSettings>): void;
  resumeRef: Ref<HTMLButtonElement>;
  moreRef: Ref<HTMLButtonElement>;
  resumeDisabled?: boolean;
  editDisabled?: boolean;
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
      {pauseName ? <p className="mf-note">Paused by {pauseName}</p> : null}
      {countdown !== undefined ? (
        <p className="mf-note" aria-live="polite">
          {countdown}
        </p>
      ) : null}
      <GlassButton
        ref={resumeRef}
        tone="go"
        size="lg"
        block
        data-part="resume"
        disabled={countdown !== undefined || resumeDisabled}
        onClick={onResume}
      >
        <Icon name="play" />
        Resume
      </GlassButton>
      {onRestart || onLeave ? (
        <div className="mf-pair">
          {onRestart ? (
            <GlassButton block data-part="restart" onClick={onRestart}>
              <Icon name="replay" />
              Restart
            </GlassButton>
          ) : null}
          {onLeave ? (
            <GlassButton block aria-label="Leave game" onClick={onLeave}>
              <Icon name="signOut" />
            </GlassButton>
          ) : null}
        </div>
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
          <GlassOrb aria-label="Edit" disabled={editDisabled} onClick={onEdit}>
            <Icon name="edit" />
          </GlassOrb>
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
