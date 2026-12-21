import type { ControllerLayout, GameManifest } from '@ogm/contracts/browser';
import { useState } from 'react';

import { ControllerEditor } from '../../../features/controller-editor/ControllerEditor';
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

function ControllerDemo() {
  const [layout, setLayout] = useState<ControllerLayout>();
  return (
    <ControllerEditor
      inputs={GOBLIN_CELLAR}
      frame={phoneFrame()}
      backdrop="/proto/art/goblin-play.webp"
      value={layout}
      onChange={setLayout}
      initialSelected="stick:aim"
    />
  );
}

export const CONTROLLER_ENTRY: Entry = {
  id: 'controller-editor',
  name: 'Controller editor',
  status: 'use',
  rule: 'The one editor for on-screen controls, on the in-game Controls page and planned for the game editor. It edits a controller layout (a preset set plus each control placed anywhere); the host draws it.',
  importLine: "import { ControllerEditor } from '../features/controller-editor/ControllerEditor';",
  exports: [],
  material: 'glass',
  demo: () => <ControllerDemo />,
};
