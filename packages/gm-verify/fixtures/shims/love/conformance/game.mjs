// SPDX-License-Identifier: CC0-1.0
import { z } from 'zod';

import { bootLoveGame } from '../../../../../sdk/src/shim-emscripten/love/runtime.js';
import { createCounterGame } from '../../../../../sdk/src/test/fixtures/counter-game.js';
import { controlEngineClock, observeGameAudio, observeLoveModule, observePrivateInput } from './probe.mjs';

const clock = controlEngineClock(() => signal('scheduler-ready', true));
const filesystem = observeLoveModule();
const audio = observeGameAudio();
const input = observePrivateInput();
const countersPath = '/home/web_user/love/ogm-fixture/counters.txt';
const keys = [
  'gameTicks',
  'renderedFrames',
  'audioTicks',
  'inputDowns',
  'inputUps',
  'nativeInputs',
  'nativePauses',
  'held',
  'resumeSamples',
  'resumeDeltaMicros',
  'resumeElapsedMicros',
];
const readPads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads.bind(navigator) : () => [];
// Supply an active physical-device reader even on a CI machine with no gamepad.
// A connected hardware device, when present, is also exposed to that reader.
const physicalPads = () => {
  let pads = [];
  try {
    pads = readPads();
  } catch (error) {
    // Browser permission policy can hide the actual device in an opaque frame.
    if (error.name !== 'SecurityError') throw error;
  }
  return [...pads].some(Boolean)
    ? pads
    : [
        {
          index: 0,
          connected: true,
          id: 'conformance-controller',
          mapping: 'standard',
          buttons: Array.from({ length: 17 }, (_, index) => ({
            pressed: index === 0,
            touched: index === 0,
            value: index === 0 ? 1 : 0,
          })),
          axes: [1, 0, 0, 0],
          timestamp: clock.nativeNow(),
        },
      ];
};
Object.defineProperty(navigator, 'getGamepads', { configurable: true, writable: true, value: physicalPads });

let checkpoint = '';
let engineRead = false;
const signal = (kind, value, id) =>
  parent.postMessage({ kind, value, id, time: performance.timeOrigin + clock.nativeNow() }, '*');
addEventListener('ogm-love-message', ({ detail }) => {
  const read = 'ogm-url:fixture:engine-read:';
  if (detail.startsWith(read)) {
    checkpoint = detail.slice(read.length);
    engineRead = true;
    signal('engine-read', { checkpoint });
  }
  if (detail === 'ogm-url:fixture:render') signal('render', true);
});
addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI }) =>
  signal('csp', { effectiveDirective, blockedURI }),
);
addEventListener('keydown', (event) => {
  if (event.isTrusted && event.code === 'Space') signal('physical-key', event.code);
});

function readCounters() {
  if (!engineRead) return Object.fromEntries(keys.map((key) => [key, 0]));
  const counters = filesystem().readFile(countersPath, { encoding: 'utf8' }).trim().split(/\s+/).map(Number);
  if (counters.length !== keys.length || counters.some((counter) => !Number.isSafeInteger(counter) || counter < 0)) {
    throw new Error('Malformed LÖVE conformance counters');
  }
  return Object.fromEntries(keys.map((key, index) => [key, counters[index]]));
}

function observe() {
  const counters = readCounters();
  const keyboard = input();
  const sound = audio();
  return {
    ...counters,
    // Space can be a native key or a host key. Only actual private synthetic
    // edges account for host presses, so a trusted Space leaked into SDL is visible.
    nativeInputs: counters.nativeInputs + Math.max(0, counters.inputDowns - keyboard.downs),
    held: Boolean(counters.held) || keyboard.held,
    gain: sound.gain,
    audioState: sound.audioState,
    registrations:
      keyboard.registrations +
      sound.registrations +
      Number(navigator.getGamepads !== physicalPads) +
      Number(typeof window.Love === 'function'),
    checkpoint,
    gamepads: Array.from(navigator.getGamepads()).filter(Boolean).length,
  };
}
globalThis.ogmEmscriptenFixtureProbe = observe;

async function advance(count) {
  // A native LÖVE startup iteration invokes love.load before gameplay starts.
  // Complete that initialization before spending the fixture's first game tick.
  if (count > 0 && !engineRead) {
    for (let attempt = 0; attempt < 8 && !engineRead; attempt++) await clock.advance(1);
    if (!engineRead) throw new Error('LÖVE startup did not read its checkpoint');
    const startedTicks = readCounters().gameTicks;
    if (startedTicks > 1) throw new Error('LÖVE startup iteration advanced more than one game tick');
    count -= startedTicks;
  }
  await clock.advance(Math.max(0, count));
}

let runtime;
addEventListener('message', async ({ data, source }) => {
  if (source !== parent || data?.kind !== 'emscripten-fixture-command') return;
  if (data.command === 'tick') await advance(data.value);
  if (data.command === 'escape') {
    for (const type of ['keydown', 'keyup']) {
      window.dispatchEvent(new KeyboardEvent(type, { code: 'Escape', key: 'Escape', bubbles: true }));
    }
  }
  if (data.command === 'dispose') runtime?.dispose();
  signal('reply', observe(), data.id);
});

const response = await fetch('./configuration.json');
if (!response.ok) throw new Error('Missing LÖVE fixture configuration');
const config = await response.json();
runtime = await bootLoveGame({
  config,
  build: 'test',
  hostOrigin: new URLSearchParams(location.search).get('appOrigin'),
  manifest: { ...createCounterGame().module.manifest, inputs: { actions: {} }, saves: true },
  /* An editor without `serialize` stands beside the game's file saves for the whole suite. */
  design: {
    schema: z
      .object({
        schemaVersion: z.literal(1).default(1),
        globals: z.object({ player: z.object({ speed: z.number().default(5) }).prefault({}) }).prefault({}),
        entities: z.record(z.string(), z.never()).default({}),
      })
      .prefault({}),
    controls: [
      {
        id: 'player.speed',
        label: 'Speed',
        scope: 'global',
        path: '/globals/player/speed',
        widget: { kind: 'slider', min: 1, max: 10, step: 1 },
        default: 5,
      },
    ],
  },
});
