import { boot } from '@gm/sdk/core';
import type { GameManifest, GameModule } from '@ogm/contracts/game';
import { z } from 'zod';

declare const FIXTURE_PATH: string;

export const manifest: GameManifest = {
  id: 'offline-fixture',
  sdk: '^1.0.0',
  title: 'Offline fixture',
  inputs: {
    actions: { jump: 'button' },
    controls: {
      gameplay: { layout: 'tap', buttons: [{ action: 'jump', icon: 'jump', label: 'Jump', behavior: 'tap' }] },
    },
  },
  presentation: { orientation: 'any', minLogical: { w: 360, h: 640 }, fit: 'responsive' },
  view: 'side',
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
  async mount(host) {
    let held = false;
    let count = 0;
    const position = document.querySelector('#position')!;
    const unsubscribe = host.input.on('jump', (value) => {
      if (value === true && !held) position.textContent = String(++count);
      held = value === true;
    });
    const response = await fetch(new URL(FIXTURE_PATH, location.href));
    const asset = await response.blob();
    document.querySelector('#asset')!.textContent = await asset.text();
    const objectUrl = URL.createObjectURL(asset);
    try {
      const local = await (await fetch(objectUrl)).blob();
      document.querySelector('#local-asset')!.textContent = await local.text();
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
    const { instance } = await WebAssembly.instantiateStreaming(fetch('/assets/value.wasm'));
    const value = instance.exports.value as () => number;
    document.querySelector('#wasm')!.textContent = String(value());
    const moduleMeta: ImportMeta = import.meta;
    document.querySelector('#module-base')!.textContent = moduleMeta.url;
    const remote = await fetch('https://offline-fixture.invalid/remote').then(
      () => 'unexpected response',
      () => 'remote blocked',
    );
    document.querySelector('#network')!.textContent = remote;
    return {
      pause() {},
      resume() {},
      dispose: unsubscribe,
      applyDesign: () => 'live',
      serialize: () => ({ saveSchemaVersion: 1, data: {} }),
      restore() {},
      net: { spawn() {}, despawn() {}, snapshot: () => ({ tick: 0, state: {} }), applySnapshot() {}, hud: () => ({}) },
    };
  },
};

void boot(game).then(() => window.dispatchEvent(new Event('gm-frame-ready')));
