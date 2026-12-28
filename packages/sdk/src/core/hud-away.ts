import type { GameMode } from './runtime.js';

const RULE = "html[data-gm-mode='edit'] [data-gm-hud] { visibility: hidden !important; }";

/** Says on `<html>` which mode the game is in. */
export function markMode(mode: GameMode): void {
  if (typeof document !== 'undefined') document.documentElement.dataset.gmMode = mode;
}

/** Takes the game's `data-gm-hud` elements away while it is edited. Returns what undoes this. */
export function hideHudWhileEditing(mode: GameMode): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = RULE;
  markMode(mode);
  return () => {
    style.remove();
    delete document.documentElement.dataset.gmMode;
  };
}
