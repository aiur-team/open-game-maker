import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { gameManifestSchema } from '@ogm/contracts/game';
import { readControlInputs } from './controls-manifest.js';

/* "Press E to open", "Hold X", "TAP A!", "press [e]": a verb, then one letter ending the phrase or followed by "to". */
const LETTER_PROMPT =
  /\b(?:[Pp]ress|[Hh]old|[Tt]ap|[Mm]ash|[Pp]ush|[Cc]lick|PRESS|HOLD|TAP|MASH|PUSH|CLICK)\s+(?:\[[A-Za-z]\]|[A-Za-z](?=\s+to\b|[!?.,:;"'`)]|$))/mu;
/* Key names: "Press Space to start", "hold Shift". */
const KEY_PROMPT =
  /\b(?:press|hold|tap|mash|push|click)\s+(?:space(?:bar)?|enter|return|shift|esc(?:ape)?|tab|ctrl)\b/iu;

/** Validate declared control sets and flag recognizable game-owned controller markup. */
export function checkControls(game: string): string[] {
  let inputs: unknown;
  try {
    inputs = readControlInputs(game);
  } catch {
    return ['manifest: unable to resolve static controls'];
  }
  const parsed = gameManifestSchema.shape.inputs.safeParse(inputs);
  if (!parsed.success) return ['gm.manifest.json: invalid inputs or forbidden self-drawn touch controls'];
  const { actions, controls } = parsed.data;
  const errors: string[] = [];
  if (!controls?.gameplay) errors.push('gm.manifest.json: inputs.controls must declare a gameplay set');
  // The host maps a controller from these alone once they exist, so a set without an entry gets a dead controller.
  const padMappings = (inputs as { externalGamepadMappings?: unknown }).externalGamepadMappings;
  if (padMappings && typeof padMappings === 'object')
    for (const name of Object.keys(controls ?? {}))
      if (!Object.hasOwn(padMappings, name))
        errors.push(`inputs.externalGamepadMappings: ${name} has no entry, so a controller does nothing there`);
  for (const [name, set] of Object.entries(controls ?? {})) {
    const needStick = set.layout !== 'tap';
    if (needStick && (!set.stick || actions[set.stick] !== 'stick'))
      errors.push(`inputs.controls.${name}: stick ${set.stick ?? '(missing)'} must name a stick action`);
    if (set.layout === 'tap' && (set.stick || set.secondStick))
      errors.push(`inputs.controls.${name}: tap layout cannot include sticks`);
    if (set.layout !== 'two-stick' && set.secondStick)
      errors.push(`inputs.controls.${name}: secondStick requires two-stick layout`);
    if (set.layout === 'two-stick' && set.stick === set.secondStick)
      errors.push(`inputs.controls.${name}: stick actions must differ`);
    if (set.layout === 'two-stick' && (!set.secondStick || actions[set.secondStick] !== 'stick'))
      errors.push(`inputs.controls.${name}: secondStick must name a stick action`);
    for (const position of ['bottom-center', 'mid-left', 'mid-right'] as const)
      if (set.buttons.filter((button) => button.position === position).length > 1)
        errors.push(`inputs.controls.${name}: only one button can sit at ${position}`);
    if (set.layout !== 'tap' && set.buttons.some((button) => button.side))
      errors.push(`inputs.controls.${name}: button sides require tap layout`);
    if (set.buttons.some((button) => button.side) && set.buttons.some((button) => button.position))
      errors.push(`inputs.controls.${name}: a set with sided buttons cannot also place buttons by position`);
    if (set.layout !== 'two-stick' && (set.secondStickMode || set.secondStickZone || set.secondStickTap))
      errors.push(
        `inputs.controls.${name}: secondStickMode, secondStickZone and secondStickTap require two-stick layout`,
      );
    if (set.secondStickTap && actions[set.secondStickTap] !== 'button')
      errors.push(`inputs.controls.${name}: secondStickTap must name a button action`);
    if (set.secondStickTap && set.secondStickMode !== 'floating')
      errors.push(`inputs.controls.${name}: secondStickTap needs secondStickMode floating`);
    const seen = new Set<string>();
    for (const button of [...set.buttons, ...(set.padButtons ?? []).map((action) => ({ action, dragStick: '' }))]) {
      if (actions[button.action] !== 'button')
        errors.push(`inputs.controls.${name}: ${button.action} must name a button action`);
      if (seen.has(button.action)) errors.push(`inputs.controls.${name}: duplicate button ${button.action}`);
      if (button.dragStick && actions[button.dragStick] !== 'stick')
        errors.push(`inputs.controls.${name}: ${button.action} dragStick must name a stick action`);
      seen.add(button.action);
    }
  }
  const scanFile = (file: string): void => {
    const source = readFileSync(file, 'utf8');
    // These patterns catch common markup and prompts; source scanning cannot prove a canvas is control-free.
    if (
      /(?:class(?:Name)?\s*[:=]\s*["'`][^"'`]*|\.)(?:virtual[-_]?(?:joystick|gamepad|dpad)|touch[-_]?(?:controls?|buttons?|joystick|dpad|pad)|ctl[-_]?(?:pad|btn)|on[-_]?screen[-_]?(?:controls?|controller|gamepad))\b/iu.test(
        source,
      ) ||
      /data-role\s*=\s*["']controls["']/iu.test(source) ||
      /\bid\s*=\s*["']touch["'][\s\S]*?\bdata-key\s*=/iu.test(source) ||
      /(?:class(?:Name)?\s*[:=]\s*["'`][^"'`]*|\.)(?:left|right|up|down|jump|attack)[-_](?:button|btn|control)\b/iu.test(
        source,
      ) ||
      /data-(?:action|key)\s*=\s*["'](?:move[-_]?)?(?:left|right|up|down|jump|attack)["']/iu.test(source) ||
      /\b(?:draw|render|create)(?:Virtual|Touch|OnScreen)(?:Button|Joystick|Dpad|Pad)\s*\(/u.test(source)
    )
      errors.push(`${relative(game, file)}: game-owned on-screen controller detected`);
    const prompt = LETTER_PROMPT.exec(source) ?? KEY_PROMPT.exec(source);
    if (prompt)
      errors.push(
        `${relative(game, file)}:${source.slice(0, prompt.index).split('\n').length}: letter prompt "${prompt[0].trim()}"; name the action and show host.controls?.glyph(action) instead (gm-input: Prompts in the game's HUD)`,
      );
  };
  const scan = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || ['node_modules', 'dist', 'test', 'tests', '__tests__'].includes(entry.name))
        continue;
      const file = join(dir, entry.name);
      if (entry.isDirectory()) scan(file);
      else if (
        entry.isFile() &&
        /\.(?:[cm]?[jt]sx?|html|css)$/u.test(entry.name) &&
        !/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(entry.name)
      )
        scanFile(file);
    }
  };
  for (const entry of readdirSync(game, { withFileTypes: true })) {
    if (
      entry.isFile() &&
      /\.(?:[cm]?[jt]sx?|html|css)$/u.test(entry.name) &&
      !/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(entry.name)
    )
      scanFile(join(game, entry.name));
  }
  scan(join(game, 'src'));
  scan(join(game, 'public'));
  return errors;
}
