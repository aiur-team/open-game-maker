import { boot } from '@gm/sdk/core';
import { createMenu } from '@gm/sdk/menu';
import type { GameManifest, GameModule, HostApi } from '@ogm/contracts/game';
import { z } from 'zod';

declare global {
  interface Window {
    __started: boolean;
    __drawFirstFrame: () => void;
    __pressedActions: string[];
  }
}

/* `controls` is the layout the title asks for (Dusk Helm's title wants none); `hold` delays the first frame. */
const params = new URLSearchParams(location.search);
const titleControls = params.get('controls') as 'none' | 'menu' | 'gameplay' | null;
let host: HostApi | undefined;
const initials = document.createElement('output');
initials.id = 'initials-result';
if (params.has('textEntry')) document.body.append(initials);

async function enterInitials() {
  initials.textContent = '';
  const value = await host?.textEntry?.open({ kind: 'initials', maxLength: 3 });
  initials.textContent = value === null ? 'Cancelled' : (value ?? 'Text entry unavailable');
}

// Dusk Helm's action shape: one stick, then the buttons the host draws and binds to a pad's a, x, b.
const manifest: GameManifest = {
  id: 'menu-fixture',
  sdk: '^1.0.0',
  title: 'Menu Fixture',
  inputs: { actions: { move: 'stick', attack: 'button', block: 'button', charge: 'button' } },
  presentation: { orientation: 'any', minLogical: { w: 360, h: 640 }, fit: 'responsive' },
  view: 'topdown',
  dimension: '2d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: [],
  gizmos: {},
  saves: false,
  overrides: { aliases: {}, retired: [] },
};

const game: GameModule<Record<string, never>, Record<string, never>> = {
  manifest,
  designSchema: z.object({}),
  controls: [],
  async mount(mounted) {
    host = mounted;
    for (const action of ['attack', 'charge']) {
      host.input.on(action, (value) => {
        if (value === true) window.__pressedActions.push(action);
      });
    }
    if (titleControls) host.controls?.set({ layout: titleControls });
    if (params.has('textEntry')) {
      host.input.on('attack', (value) => {
        if (value === true) initials.dataset.attacked = 'true';
      });
    }
    if (params.get('textEntry') === 'mount') await enterInitials();
    return {
      pause() {},
      resume() {},
      dispose() {},
      applyDesign: () => 'live',
      serialize: () => ({ saveSchemaVersion: 1, data: {} }),
      restore() {},
      net: {
        spawn() {},
        despawn() {},
        snapshot: () => ({ tick: 0, state: {} }),
        applySnapshot() {},
        hud: () => ({}),
      },
    };
  },
};

window.__started = false;
window.__pressedActions = [];
await boot(game, { hostOrigin: 'http://127.0.0.1:4173' });
const title = document.querySelector<HTMLElement>('#title')!;
const menu = createMenu({ root: title, rootScreen: true });
title.querySelector('#play')!.addEventListener('click', () => {
  window.__started = true;
  menu.dispose();
  title.hidden = true;
  if (titleControls) host?.controls?.set({ layout: 'gameplay' });
});
if (params.get('textEntry') === '1') {
  const entry = title.querySelector<HTMLButtonElement>('#settings')!;
  entry.textContent = 'Enter initials';
  entry.addEventListener('click', enterInitials);
}
/* A DOM title has no canvas for the games host to observe, so the game reports its first frame itself. */
window.__drawFirstFrame = () => window.dispatchEvent(new Event('gm-frame-ready'));
if (!params.has('hold')) window.__drawFirstFrame();
