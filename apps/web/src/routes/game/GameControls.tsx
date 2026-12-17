import type { ReactNode } from 'react';

import type { PlayerSettings } from '@ogm/contracts/browser';

import type { GameFrameController } from '../../features/editor/frame';
import { GameControlList } from '../../features/game-menu/family/GameControlList';
import { OnScreenControls } from '../../features/settings/OnScreenControls';
import { gameControlRows } from './game-control-rows';
import { useControlInput } from './useControlInput';

export function GameControls({
  frame,
  settings,
  onChange,
  keyboardBindings,
  children,
}: {
  frame: GameFrameController;
  settings: PlayerSettings;
  onChange(patch: Partial<PlayerSettings>): void;
  keyboardBindings?: Record<string, string>;
  children: ReactNode;
}) {
  const manifest = frame.state?.().manifest;
  const { modality, profile } = useControlInput(frame);
  const rows = manifest
    ? gameControlRows({
        inputs: manifest.inputs,
        modality,
        profile,
        keyboardBindings: keyboardBindings ?? manifest.controlBindings,
        portablePad: manifest.portable && 'pad' in manifest.portable ? manifest.portable.pad : undefined,
      })
    : [];

  return (
    <>
      <OnScreenControls settings={settings} onChange={onChange} />
      <GameControlList rows={rows} />
      {children}
    </>
  );
}
