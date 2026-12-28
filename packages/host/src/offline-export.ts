import { OFFLINE_EXPORT_KEY } from '@ogm/iframe-bridge/offline';

import { createGameFrame, type GameFrame } from './frame.js';
import { OFFLINE_CONTENT_ORIGIN, type OfflineFiles } from './offline-frame.js';

export interface OfflinePage {
  gameId: string;
  buildId: string;
  html: string;
  gameScript: string;
  frameScript: string;
  files: OfflineFiles;
}

function serialize(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

export function offlineCsp(nonce: string, framing: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'wasm-unsafe-eval'`,
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data: blob:',
    'media-src data: blob:',
    'worker-src blob:',
    'connect-src blob:',
    "form-action 'none'",
    framing,
  ].join('; ');
}

export function mountOfflineExport(
  container: HTMLElement,
  status: HTMLElement,
  page: OfflinePage,
  nonce: string,
): GameFrame {
  return createGameFrame({
    container,
    gameId: page.gameId,
    buildId: page.buildId,
    build: 'published',
    mode: 'play',
    playerIndex: 0,
    tier: matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop',
    capabilities: [],
    role: () => 'player',
    offlineDocument(identity) {
      const header =
        `<meta http-equiv="Content-Security-Policy" content="${offlineCsp(nonce, "frame-src 'none'")}; base-uri ${OFFLINE_CONTENT_ORIGIN}">` +
        `<base href="${OFFLINE_CONTENT_ORIGIN}/">` +
        `<script nonce="${nonce}">window[${serialize(OFFLINE_EXPORT_KEY)}]=${serialize(identity)};window.__gmOfflineFiles=${serialize(page.files)};window.addEventListener('pointerdown',e=>{if(['touch','mouse','pen'].includes(e.pointerType))window.parent.postMessage(e.pointerType==='touch'?{type:'ogm.frame.touch.v1'}:{type:'ogm.frame.other.v1',mouse:true},'*')},{capture:true,passive:true});window.addEventListener('keydown',e=>{if(!e.repeat)window.parent.postMessage({type:'ogm.frame.other.v1'},'*')},true);window.__ogmTouchObserverV1=true;</script>` +
        `<script nonce="${nonce}">${page.frameScript}</script>`;
      return page.html
        .replace(/<head\b[^>]*>/iu, (tag) => tag + header)
        .replace(/<\/body\s*>/iu, (tag) => `<script type="module" nonce="${nonce}">${page.gameScript}</script>${tag}`);
    },
    onLoad(event) {
      if (event.t === 'load.frame') status.hidden = true;
    },
    onError(error) {
      status.hidden = false;
      status.textContent = error.message;
    },
  });
}
