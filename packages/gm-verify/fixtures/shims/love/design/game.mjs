/* global location, addEventListener, fetch, URLSearchParams */
// SPDX-License-Identifier: CC0-1.0
import { z } from 'zod';

import { bootLoveGame } from '../../../../../sdk/src/shim-emscripten/love/runtime.js';
import { createCounterGame } from '../../../../../sdk/src/test/fixtures/counter-game.js';

z.config({ jitless: true });

const log = (globalThis.loveLog = []);
addEventListener('ogm-love-message', ({ detail }) => {
  if (detail.startsWith('ogm-url:fixture:')) log.push(detail.slice('ogm-url:fixture:'.length));
});

const schema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    globals: z
      .object({
        player: z.object({ speed: z.number().default(1) }).prefault({}),
        title: z.object({ text: z.string().default('Title') }).prefault({}),
      })
      .prefault({}),
    entities: z.record(z.string(), z.never()).default({}),
  })
  .prefault({});
const control = (id, widget, fallback) => ({
  id,
  label: id,
  scope: 'global',
  path: `/globals/${id.replace('.', '/')}`,
  widget,
  default: fallback,
});
const controls = [
  control('player.speed', { kind: 'slider', min: 0, max: 20, step: 1 }, 1),
  control('title.text', { kind: 'text', maxLength: 100_000 }, 'Title'),
];

const fixture = new URLSearchParams(location.search).get('fixture');
const online = fixture === 'online' || fixture === 'network';
const buttons = fixture === 'network' ? ['net.host', 'net.join', 'net.kick', 'net.leave'] : ['player.jump'];
const response = await fetch(`./${fixture}.json`);
const { config } = await response.json();
const base = createCounterGame().module.manifest;
await bootLoveGame({
  config,
  build: 'test',
  manifest: {
    ...base,
    saves: false,
    inputs: { actions: {} },
    ...(online ? { net: { authority: 'host', maxSeats: 4, whenPlayerAway: 'play-on' } } : {}),
    editorPanels: [
      { id: 'tuning', controls: controls.map(({ id }) => id), actions: buttons.map((id) => ({ id, label: id })) },
    ],
  },
  design: { schema, controls },
});
