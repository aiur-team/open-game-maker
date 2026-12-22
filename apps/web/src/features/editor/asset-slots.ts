import type { ControlDecl } from '@ogm/contracts/browser';

/** A slot for music or effects. It may play nothing: `null` in a single slot, an empty list in a pool. */
export function isSoundSlot({ widget }: ControlDecl): boolean {
  return widget.kind === 'asset' && widget.assetKind !== 'animation';
}
