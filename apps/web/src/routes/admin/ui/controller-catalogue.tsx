import type { GameManifest } from '@ogm/contracts/browser';
import { useState } from 'react';

import { ControllerDesigner } from '../../../features/controller-editor/designer/ControllerDesigner';
import { designFromHost } from '../../../features/controller-editor/designer/design-layout';
import type { Entry } from './catalogue';

/* Goblin Cellar's controls as published (open-games games/goblin-cellar/gm.manifest.json): its aim stick floats and attacks on a tap. */
const GOBLIN_CELLAR: GameManifest['inputs'] = {
  actions: {
    move: 'stick',
    aim: 'stick',
    attack: 'button',
    block: 'button',
    healthPotion: 'button',
    firePotion: 'button',
    use: 'button',
  },
  icons: { attack: 'attack', use: 'use', healthPotion: 'heart', firePotion: 'flame', block: 'block' },
  controls: {
    gameplay: {
      layout: 'two-stick',
      stick: 'move',
      secondStick: 'aim',
      secondStickMode: 'floating',
      secondStickZone: { width: 0.5, height: 0.5 },
      secondStickTap: 'attack',
      buttons: [
        {
          action: 'block',
          icon: 'block',
          label: 'Block',
          behavior: 'hold',
          position: 'bottom-center',
          dragStick: 'aim',
        },
        { action: 'healthPotion', icon: 'heart', label: 'Health potion', behavior: 'tap', position: 'mid-left' },
        { action: 'firePotion', icon: 'flame', label: 'Fire potion', behavior: 'tap', position: 'mid-right' },
      ],
    },
  },
};

/* The host places some controls by the screen's orientation, so the preview phone turns with the screen. */
const phoneFrame = () =>
  window.innerWidth > window.innerHeight ? { width: 844, height: 390 } : { width: 390, height: 844 };

/* The designer opens on Goblin Cellar's own controls, read from the host as play draws them. */
function ControllerDemo() {
  const [frame] = useState(phoneFrame);
  const [seed] = useState(() => designFromHost(GOBLIN_CELLAR, undefined, frame, true));
  return <ControllerDesigner inputs={GOBLIN_CELLAR} seed={seed} frame={frame} onSave={() => undefined} />;
}

export const CONTROLLER_ENTRY: Entry = {
  id: 'controller-editor',
  name: 'Controller editor',
  status: 'use',
  rule: 'The one editor for on-screen controls, on the in-game Controls page and planned for the game editor. Edit picks a start (Custom, or a game to copy); the + adds a single control or a set of four; every control is listed and set up one by one. It saves a controller layout the host draws.',
  importLine: "import { ControllerDesigner } from '../features/controller-editor/designer/ControllerDesigner';",
  exports: [],
  material: 'glass',
  demo: () => <ControllerDemo />,
};
