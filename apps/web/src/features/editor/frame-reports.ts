import type { GameFrame } from '@gm/host';

import type { GameFrameState } from './frame';
import { afterReport } from './now-playing';
import { declaredPanelState } from './panel-reports';

type Reported = Pick<GameFrameState, 'back' | 'hd2d' | 'inPlay' | 'playing' | 'editorPanels'>;

/** Keeps what the running game reports: its Back button, whether a game is going on and, for the editor, its light, sounds and panels. */
export function followReports(
  frame: Pick<GameFrame, 'on'>,
  state: () => GameFrameState,
  change: (reported: Reported) => void,
): () => void {
  const stops = [
    frame.on('host.back', (back) => change({ back })),
    frame.on('host.inPlay', ({ inPlay }) => change({ inPlay })),
    frame.on('hd2d.scene', (hd2d) => change({ hd2d })),
    frame.on('editor.playing', (playing) => change({ playing: afterReport(state().playing, playing) })),
    frame.on('editor.panels.set', ({ panels }) => {
      const { manifest } = state();
      if (manifest) change({ editorPanels: declaredPanelState(manifest, panels) });
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
