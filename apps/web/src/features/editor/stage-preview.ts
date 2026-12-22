import type { GameManifest } from '@ogm/contracts/browser';

import { apiResourceCredentials, apiResourceUrl } from '../../lib/api/origin';
import type { GameFrameController, GameFrameState } from './frame';
import type { EditorStage } from './api';

const manifest: GameManifest = {
  id: 'stage-preview',
  sdk: '*',
  title: 'Preview',
  inputs: { actions: {} },
  presentation: { orientation: 'any', minLogical: { w: 640, h: 360 }, fit: 'responsive' },
  view: 'fixed',
  dimension: '2d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: ['place'],
  gizmos: {},
  saves: false,
  overrides: { aliases: {}, retired: [] },
};

export function containedStagePoint(
  point: { x: number; y: number },
  width: number,
  height: number,
  mediaWidth: number,
  mediaHeight: number,
): { x: number; y: number } | undefined {
  if (Math.min(width, height, mediaWidth, mediaHeight) <= 0) return undefined;
  const scale = Math.min(width / mediaWidth, height / mediaHeight);
  const w = mediaWidth * scale;
  const h = mediaHeight * scale;
  const x = (point.x * width - (width - w) / 2) / w;
  const y = (point.y * height - (height - h) / 2) / h;
  if (x < 0 || x > 1 || y < 0 || y > 1) return undefined;
  return { x, y };
}

/** The shell shows reviewed media until a runnable preview or build is available. */
export function mountStagePreview(
  container: HTMLElement,
  stage: EditorStage,
  onState: (state: GameFrameState) => void,
): GameFrameController {
  const media = document.createElement(stage.kind === 'clip' ? 'video' : 'img');
  const credentials = apiResourceCredentials(stage.url);
  if (credentials) media.crossOrigin = credentials;
  if (media instanceof HTMLVideoElement) {
    media.autoplay = true;
    media.loop = true;
    media.muted = true;
    media.playsInline = true;
    if (stage.poster) media.poster = apiResourceUrl(stage.poster);
  } else {
    media.alt = '';
  }
  Object.assign(media.style, { width: '100%', height: '100%', objectFit: 'contain' });
  container.append(media);
  const state: GameFrameState = {
    bridgeState: 'ready',
    dropped: 0,
    manifest,
    load: { phase: 'ready', loaded: 1, total: 1, done: true },
  };
  let disposed = false;
  let failed = false;
  const timeout = setTimeout(() => {
    if (!disposed) {
      failed = true;
      onState({ bridgeState: 'error', dropped: 0 });
    }
  }, 30_000);
  const ready = () => {
    if (disposed || failed) return;
    clearTimeout(timeout);
    state.firstFrame = true;
    onState({ ...state });
  };
  media.addEventListener(stage.kind === 'clip' ? 'loadeddata' : 'load', ready, { once: true });
  media.addEventListener(
    'error',
    () => {
      clearTimeout(timeout);
      if (!disposed && !failed) {
        failed = true;
        onState({ bridgeState: 'error', dropped: 0 });
      }
    },
    { once: true },
  );
  media.src = apiResourceUrl(stage.url);
  const noop = () => {};
  return {
    state: () => state,
    setMode: noop,
    setSettings: noop,
    applyDesign: noop,
    pick: noop,
    pickAt: async () => [],
    project: async () => null,
    select: noop,
    camera: noop,
    validatePlacement: async () => ({ ok: false, reason: 'This is a preview.' }),
    onPicked: () => noop,
    onScreen: () => noop,
    pause: noop,
    resume: noop,
    restoreSave: async () => {
      throw new Error('Save restore unavailable');
    },
    confirmSaveRecovery: noop,
    onSaveLoadError: () => noop,
    sendRoomMessage: noop,
    onSaveWrite: () => noop,
    onEvent: () => noop,
    netInfo: async () => undefined,
    captureStill: async () => undefined,
    dispose: () => {
      disposed = true;
      clearTimeout(timeout);
      media.remove();
    },
  };
}
