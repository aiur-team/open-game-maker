import { firstDifference, getPointer, setPointer } from '../json.js';
import type { Check } from '../types.js';
import { linkedChange } from './linked-change.js';
import { controlTargets, controlValues, fail, message, pass, unchecked, withSession } from './util.js';

/**
 * A4 §10.3 (2): every control accepts its min, max and default, a sound slot also accepts nothing at all, and applying
 * the original design afterwards leaves `renderGameToText` byte-equal to the baseline. A value takes those along that it
 * is tied to. With `--editor`, a control that says it changes the running game must not restart it.
 */
export const c02Controls: Check = {
  id: 'C2',
  name: 'controls-round-trip',
  async run(ctx) {
    const { controls, design } = ctx.game;
    if (controls.length === 0) return unchecked('the game declares no controls');
    return withSession(ctx, {}, async (session) => {
      const baseline = await session.text();
      let applied = 0;
      for (const control of controls) {
        const targets = controlTargets(control, design);
        if (targets.length === 0) return fail(`control ${control.id} matches no design target`);
        for (const pointer of targets) {
          for (const value of controlValues(control)) {
            const { doc, patches, moved } = linkedChange(controls, control, pointer, design, value);
            const back = patches.map(({ path }) => {
              const at = `/${path.map((part) => String(part).replaceAll('~', '~0').replaceAll('/', '~1')).join('/')}`;
              return setPointer(design, at, getPointer(design, at)).patch;
            });
            try {
              const result = await session.applyDesign(doc, patches);
              if (ctx.editor && result === 'restart-scene' && moved.every(({ applies = 'live' }) => applies === 'live'))
                return fail(`control ${control.id} says it applies live, but it restarts the scene`);
              await session.applyDesign(design, back);
            } catch (error) {
              return fail(`control ${control.id} = ${JSON.stringify(value)}: ${message(error)}`);
            }
            const after = await session.text();
            const diff = firstDifference(after, baseline);
            if (diff !== null) {
              return fail(`control ${control.id} = ${JSON.stringify(value)} left ${diff} changed after revert`);
            }
            applied += 1;
          }
        }
      }
      return pass(`${applied} control values applied and reverted byte-equal`);
    });
  },
};
