import type { ControlDecl, DesignDoc, EditorCommand, EditorPreset } from '@ogm/contracts/browser';
import { canonical, linkedChanges, validateValue } from '@ogm/design-log/browser';

import { sameDoc } from '../hd2d/controls';
import { lightCommand, lightIn, presetLight, type Light, type LookPreset } from '../look/light';
import { hasInput } from './control-inputs';

type Values = EditorPreset['values'];

const isGlobal = ({ scope }: ControlDecl) => scope === 'global';
const valueIn = (doc: DesignDoc, { id, default: own }: ControlDecl) => doc.globals[id] ?? own;

/**
 * What a preset changes in a design: the settings it names that have another value, with all that those move. `usable` is
 * how many of its values the game still takes, and `lost` how many it does not.
 */
export function presetChange(controls: readonly ControlDecl[], doc: DesignDoc, values: Values) {
  const byId = new Map(controls.filter(isGlobal).map((control) => [control.id, control]));
  const usable: Values = {};
  let lost = 0;
  for (const [id, value] of Object.entries(values)) {
    const control = byId.get(id);
    /* A curve is fitted to the length the game has now. */
    const { widget } = control ?? {};
    const fits =
      control &&
      validateValue(
        widget?.kind === 'curve' && Array.isArray(value)
          ? { ...control, widget: { ...widget, length: value.length } }
          : control,
        value,
      ).ok;
    if (fits) usable[id] = value;
    else lost += 1;
  }
  const now = (id: string) => {
    const control = byId.get(id);
    return control && valueIn(doc, control);
  };
  const wanted = linkedChanges([...byId.values()], now, usable);
  const commands = Object.entries(wanted)
    .filter(([id, value]) => canonical(value) !== canonical(now(id)))
    .map(([control, value]): EditorCommand => ({ op: 'set', control, targets: 'global', value }));
  return { commands, usable: Object.keys(usable).length, lost };
}

/** The same with what a look keeps besides: the light of the running scene. */
export function lookChange(controls: readonly ControlDecl[], doc: DesignDoc, preset: LookPreset, light?: Light) {
  const change = presetChange(controls, doc, preset.values);
  const next = light && presetLight(doc, light, preset);
  /* Its light can't be here, so nothing shows that this look is the one. */
  if (!light || !next) return preset.hd2d || preset.lights ? { ...change, usable: 0 } : change;
  const isThere = sameDoc(next, lightIn(doc, light));
  return {
    ...change,
    commands: isThere ? change.commands : [...change.commands, lightCommand(doc, light, next)],
    usable: change.usable + 1,
  };
}

/** The settings of a list that a preset can keep. */
export const presetControls = (controls: readonly ControlDecl[]) =>
  controls.filter((control) => isGlobal(control) && hasInput(control));

/** The values these settings have in a design, for a new preset. */
export const valuesNow = (controls: readonly ControlDecl[], doc: DesignDoc): Values =>
  Object.fromEntries(controls.map((control) => [control.id, valueIn(doc, control)]));
