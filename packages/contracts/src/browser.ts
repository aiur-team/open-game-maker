// Compatibility entry point. Group new browser exports in the corresponding domain module.
export * from './browser/assets.js';
export * from './browser/creation.js';
export * from './browser/editor.js';
export * from './browser/game.js';
export * from './browser/multiplayer.js';
export * from './browser/platform.js';

export type { InputFrame, Phase } from './room.js';
export type { Patch } from './bridge.js';
