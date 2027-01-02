import { useId, type Ref } from 'react';

import type { GameManifest, PlayerSettings } from '@ogm/contracts/browser';

import { GlassOrb, GlassSheet } from '../../components/glass';
import type { GameFrameController } from '../../features/editor/frame';
import { GameControlList } from '../../features/game-menu/family/GameControlList';
import { ControlsPage } from '../../features/game-menu/family/SettingsPages';
import { moveMenuFocus } from '../../features/game-menu/family/menu-focus';
import { OnScreenControls } from '../../features/settings/OnScreenControls';
import { appControlRows, gameControlRows } from './game-control-rows';
import { useControlInput } from './useControlInput';
import './game-controls-sheet.css';

/* The GameControls board (docs/design/ux-canvas/project/GameControls.dc.html:28-46): a strong sheet over the scrim,
   Back, title and Close, the On-screen group, then the game's controls. */
export function GameControlsSheet({
  frame,
  gameId,
  settings,
  onChange,
  actions,
  defaults,
  bindings,
  reservedKeys,
  onBindings,
  backRef,
  onBack,
  onClose,
  resumeDisabled,
}: {
  frame: GameFrameController;
  /** The game being played; with it the player designs this game's on-screen controller. */
  gameId?: string;
  settings: PlayerSettings;
  onChange(patch: Partial<PlayerSettings>): void;
  actions: GameManifest['inputs']['actions'];
  defaults?: Record<string, string>;
  bindings?: Record<string, string>;
  reservedKeys?: string[];
  /** The player's remapped keys, or null to restore the game's defaults. */
  onBindings(next: Record<string, string> | null): void;
  backRef: Ref<HTMLButtonElement>;
  onBack(): void;
  onClose(): void;
  resumeDisabled: boolean;
}) {
  const titleId = useId();
  const manifest = frame.state?.().manifest;
  const { modality, profile } = useControlInput(frame);
  const rows = manifest
    ? gameControlRows({
        inputs: manifest.inputs,
        modality,
        profile,
        keyboardBindings: bindings ?? manifest.controlBindings,
        portablePad: manifest.portable && 'pad' in manifest.portable ? manifest.portable.pad : undefined,
      })
    : [];

  return (
    <div
      className="platform-pause-shade game-controls-frame g rim phone"
      data-gm-overlay-allowed
      data-gamepad-escape-target
    >
      <div className="ogm-glass-scrim scrim" />
      <GlassSheet
        className="mf platform-pause-dialog game-controls-sheet sheet pane strong"
        modalTitleId={titleId}
        data-studio-menu-boundary
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            onBack();
          } else {
            moveMenuFocus(event, true);
          }
        }}
      >
        <header className="game-controls-header gc-hd">
          <GlassOrb ref={backRef} className="orb sm" aria-label="Back" size="sm" onClick={onBack}>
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
          <h2 id={titleId} className="h2">
            Controls
          </h2>
          <GlassOrb className="orb sm" aria-label="Close" size="sm" onClick={onClose} disabled={resumeDisabled}>
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </GlassOrb>
        </header>
        <div className="game-controls-body">
          <OnScreenControls
            settings={settings}
            onChange={onChange}
            material="card"
            inputs={manifest?.inputs}
            game={gameId && manifest ? { id: gameId, title: manifest.title } : undefined}
            makerLayout={frame.makerLayout?.()}
            groupClassName="game-controls-group grp"
          />
          <GameControlList rows={rows} />
          {modality === 'gamepad' && <GameControlList rows={appControlRows()} label="Open Game Maker controls" />}
          <ControlsPage
            actions={actions}
            defaults={defaults}
            bindings={bindings}
            reservedKeys={reservedKeys}
            onChange={onBindings}
            onReset={() => onBindings(null)}
          />
        </div>
      </GlassSheet>
    </div>
  );
}
