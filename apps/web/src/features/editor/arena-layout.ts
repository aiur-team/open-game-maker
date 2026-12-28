import { BRIDGE_MAX_BYTES, type ArenaPlacement } from '@ogm/contracts/browser';

/** The bridge serializes the whole envelope; reserve both maximum identifier lengths. */
export function tooLongForBridge(layout: ArenaPlacement[]) {
  const id = 'x'.repeat(64);
  const payload = { phase: 'reset', layout, operationId: id };
  return JSON.stringify({ v: 1, id, t: 'editor.arena', payload }).length > BRIDGE_MAX_BYTES;
}
