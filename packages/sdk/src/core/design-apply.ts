import type { HostToGame, Patch } from '@ogm/contracts/bridge';
import type { GameModule } from '@ogm/contracts/game';

import { designAtControlPaths } from './control-paths.js';
import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';
import { takeLooks } from '../looks/design.js';

/** Gives the running game a stored design. A game that refuses it goes back to the one it had. */
export function createDesignApply<D, S>(
  module: GameModule<D, S>,
  designState: { current?: D },
  recorders: readonly { recordDesign(patches: Patch[]): void }[],
  send: SendEnvelope,
) {
  let colourRev: number | undefined;
  return (active: RuntimeImpl<D, S>, envelope: Extract<HostToGame, { t: 'design.apply' }>): void => {
    const { stored, looks, only } = takeLooks(module.controls, envelope.payload);
    const { doc, patches } = designAtControlPaths(module, stored);
    const design = module.designSchema.safeParse(doc);
    if (!design.success)
      return void send('error', { code: 'apply_failed', message: design.error.message }, envelope.id);
    /* A colour is no change to the game: it must not end a run. The editor sends it again, saved, without patches. */
    const { rev } = envelope.payload;
    const confirms = colourRev !== undefined && rev > colourRev && envelope.payload.patches.length === 0;
    colourRev = only ? rev : undefined;
    if ((only || confirms) && JSON.stringify(design.data) === JSON.stringify(designState.current)) {
      active.looks.set(looks);
      return void send('design.applied', { rev, result: 'live' }, envelope.id);
    }
    const before = active.instance.serialize();
    const nextDesign = structuredClone(design.data);
    try {
      const result = active.instance.applyDesign(nextDesign, patches);
      designState.current = structuredClone(design.data);
      for (const recorder of recorders) recorder.recordDesign(patches);
      active.looks.set(looks);
      send('design.applied', { rev, result }, envelope.id);
    } catch (error) {
      try {
        if ('current' in designState) active.instance.applyDesign(structuredClone(designState.current as D), []);
      } catch {
        // The original apply failure remains the useful host-facing error.
      }
      try {
        active.instance.restore(before);
      } catch {
        // Preserve the original apply failure when game rollback also fails.
      }
      send('error', { code: 'apply_failed', message: String(error) }, envelope.id);
    }
  };
}
