import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import { bindControlSet, defaultGamepadMapping } from '@gm/host';
import {
  HOST_BUTTONS,
  PAD_INPUT_SETS,
  PROFILES,
  RESERVED_HOST_BUTTONS,
  portableManifestSchema,
  profileSchema,
  resolveHostButton,
  type HostButton,
  type PortableManifest,
  type Profile,
} from '@ogm/contracts';
import { gameManifestSchema, type GameManifest } from '@ogm/contracts/game';
import { scoreboardDeclSchema } from '@ogm/contracts/handheld';
import { askedControls } from '@ogm/contracts/input';

import { readControlInputs } from './controls-manifest.js';
import { checkPortableBudget } from './portable-check-budget.js';
import { checkPortableSource } from './portable-check-source.js';

export type PortableFinding = {
  severity: 'error' | 'warning';
  code: string;
  profile?: Profile;
  file: string;
  line?: number;
  message: string;
};

export type PortableCheckResult = { ok: boolean; profiles: Profile[]; findings: PortableFinding[] };

type Inputs = GameManifest['inputs'];
type BrowserPortable = Exclude<PortableManifest, { kind: 'rom' }>;
type ControlButton = { action: string; icon?: string };
type InputSet = { name: string; actions: Inputs['actions']; buttons?: ControlButton[] };
type ProfileFinding = (code: string, message: string, profile?: Profile) => void;

const MANIFEST = 'gm.manifest.json';
const DPAD_DIRECTIONS = ['up', 'down', 'left', 'right'] as const;
const DEFAULT_POSITIONAL_BUTTONS = [
  ...new Set(
    Object.values(defaultGamepadMapping(Object.fromEntries(HOST_BUTTONS.map((name) => [name, 'button'] as const)))),
  ),
].flatMap((button) => {
  const positional = resolveHostButton(button);
  return positional ? [positional] : [];
});

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function inputSets(inputs: Inputs, legacy: boolean, add: ProfileFinding): InputSet[] {
  /* A controller keeps the buttons of the set the game asked for, however the screen is held. */
  const controls = askedControls(inputs.controls ?? {});
  const sets: InputSet[] = [];
  if (legacy || !Object.hasOwn(controls, 'gameplay'))
    sets.push({ name: 'default gamepad fallback', actions: inputs.actions });

  for (const [name, set] of Object.entries(controls)) {
    const actions: Inputs['actions'] = Object.create(null);
    const assign = (action: string | undefined, kind: 'stick' | 'button') => {
      if (!action) return;
      if (inputs.actions[action] !== kind)
        add('control-action-kind', `Control set "${name}" must declare "${action}" as a ${kind}.`);
      else actions[action] = kind;
    };
    if (set.layout !== 'tap') assign(set.stick, 'stick');
    if (set.layout === 'two-stick') assign(set.secondStick, 'stick');
    const buttons: ControlButton[] = [...set.buttons];
    const tap = set.layout === 'two-stick' ? set.secondStickTap : undefined;
    if (tap && !buttons.some(({ action }) => action === tap)) buttons.push({ action: tap });
    for (const extra of set.padButtons ?? [])
      if (!buttons.some(({ action }) => action === extra)) buttons.push({ action: extra });
    for (const { action } of buttons) assign(action, 'button');
    sets.push({ name, actions, buttons });
  }
  const available = new Set(sets.flatMap((set) => Object.keys(set.actions)));
  for (const [action, kind] of Object.entries(inputs.actions)) {
    if (kind !== 'axis' && !available.has(action))
      add('unreachable-action', `Action "${action}" is missing from every active control set.`);
  }
  return sets;
}

function checkPad(
  profile: Profile,
  inputs: Inputs,
  sets: InputSet[],
  overrides: BrowserPortable['pad'],
  add: ProfileFinding,
): void {
  const profileInput = PROFILES[profile].inputSets.includes('pad-full') ? 'pad-full' : 'pad-min';
  const device = PAD_INPUT_SETS[profileInput];
  const available = new Set<HostButton>(device.buttons);
  // A device without sticks can drive one declared stick action using the D-pad.
  const stickLimit = Math.max(device.sticks.length, 1);
  if (profile !== 'web') {
    for (const [action, kind] of Object.entries(inputs.actions)) {
      if (kind === 'axis')
        add('handheld-axis', `Handheld controls cannot reach axis action "${action}". Use a stick or button.`, profile);
    }
  }

  for (const set of sets) {
    const sticks = Object.keys(set.actions).filter((action) => set.actions[action] === 'stick');
    for (const action of sticks.slice(stickLimit))
      add('unreachable-stick', `The ${profileInput} input set cannot reach stick "${action}" in ${set.name}.`, profile);

    const buttons = Object.keys(set.actions).filter((action) => set.actions[action] === 'button');
    const defaults = set.buttons
      ? defaultGamepadMapping(set.actions)
      : bindControlSet({ set: undefined, actions: set.actions, portablePad: overrides }).mapping;
    const used = new Set<HostButton>(buttons.flatMap((action) => (overrides?.[action] ? [overrides[action]] : [])));
    const preferred = new Map<string, HostButton>();
    for (const { action, icon } of set.buttons ?? []) {
      if (set.actions[action] !== 'button' || overrides?.[action]) continue;
      const position = icon === 'confirm' ? 'south' : icon === 'back' ? 'east' : undefined;
      if (position && !used.has(position)) {
        preferred.set(action, position);
        used.add(position);
      }
    }
    const assigned = new Map<HostButton, string[]>();
    const dpadStick = device.sticks.length === 0 ? sticks[0] : undefined;
    if (dpadStick) for (const direction of DPAD_DIRECTIONS) assigned.set(direction, [dpadStick]);
    for (const action of buttons) {
      // Named sets fill their remaining positions after overrides and icon preferences.
      const automatic = set.buttons ? DEFAULT_POSITIONAL_BUTTONS.find((position) => !used.has(position)) : undefined;
      const button = overrides?.[action] ?? preferred.get(action) ?? automatic ?? resolveHostButton(defaults[action]!);
      if (!button || !available.has(button) || RESERVED_HOST_BUTTONS.includes(button)) {
        add(
          'unreachable-button',
          `Action "${action}" in ${set.name} has no available ${profileInput} button${button ? ` (${button})` : ''}.`,
          profile,
        );
        continue;
      }
      used.add(button);
      const bound = assigned.get(button) ?? [];
      bound.push(action);
      assigned.set(button, bound);
    }
    for (const [button, actions] of assigned) {
      if (actions.length > 1)
        add(
          'pad-collision',
          `${button === 'r1' ? 'RB (r1)' : button} binds ${actions.map((action) => `"${action}"`).join(', ')} in ${set.name}. Assign distinct positions in portable.pad.`,
          profile,
        );
    }
  }
}

export function checkPortable(directory: string, requested?: Profile): PortableCheckResult {
  const root = realpathSync(directory);
  const findings: PortableFinding[] = [];
  const add: ProfileFinding = (code, message, profile) =>
    findings.push({ severity: 'error', code, profile, file: MANIFEST, message });
  let manifest: Record<string, unknown>;
  try {
    const value = record(JSON.parse(readFileSync(join(root, MANIFEST), 'utf8')));
    if (!value) throw new Error('expected a JSON object');
    manifest = value;
  } catch (error) {
    const detail = (error as Error).message;
    add('manifest-invalid', `Could not read ${MANIFEST}: ${detail.replace(join(root, MANIFEST), MANIFEST)}`);
    return { ok: false, profiles: requested ? [requested] : [], findings };
  }

  const rawPortable = record(manifest.portable);
  const rawPad = record(rawPortable?.pad) ?? {};
  for (const [action, value] of Object.entries(rawPad)) {
    const position = typeof value === 'string' ? resolveHostButton(value) : undefined;
    if (position && RESERVED_HOST_BUTTONS.includes(position))
      add('reserved-button', `"${action}" binds ${position}, which the host reserves for system controls.`);
  }
  const parsed = portableManifestSchema.safeParse(manifest.portable);
  if (manifest.portable === undefined)
    add('portable-manifest-missing', 'Declare a portable block before claiming a portable profile.');
  else if (!parsed.success)
    for (const issue of parsed.error.issues)
      add(
        'portable-manifest-invalid',
        `portable${issue.path.length ? `.${issue.path.join('.')}` : ''}: ${issue.message}`,
      );
  const portable = parsed.data;
  const rawTargets = Array.isArray(rawPortable?.targets) ? rawPortable.targets : [];
  const profiles = requested
    ? [requested]
    : [
        ...new Set(
          portable?.targets ??
            rawTargets.filter((target): target is Profile => profileSchema.safeParse(target).success),
        ),
      ];
  if (!profiles.length && manifest.portable === undefined) profiles.push('web');
  if (portable?.kind === 'rom') return { ok: findings.length === 0, profiles, findings };

  let rawInputs: unknown;
  try {
    rawInputs = readControlInputs(root);
  } catch {
    rawInputs = manifest.inputs;
    add('unverified-inputs', 'Could not verify that the source and JSON manifest declare the same static controls.');
  }
  const inputs = gameManifestSchema.shape.inputs.safeParse(rawInputs);
  if (!inputs.success) add('inputs-invalid', 'Declare valid static input actions and control sets.');
  if (inputs.success) {
    for (const action of Object.keys(rawPad))
      if (inputs.data.actions[action] !== 'button')
        add('pad-action-kind', `portable.pad must map a declared button action; found "${action}".`);
  }
  const scoreboards = z.array(scoreboardDeclSchema).optional().safeParse(manifest.scoreboards);
  if (!scoreboards.success)
    add('scoreboards-invalid', 'Declare valid top-level scoreboard keys, titles, orders and units.');
  const sets = inputs.success ? inputSets(inputs.data, !portable, add) : [];
  const saveSchema = gameManifestSchema.shape.saveSchema.safeParse(manifest.saveSchema);
  const migratesFrom = gameManifestSchema.shape.migratesFrom.safeParse(manifest.migratesFrom);
  const entries: Partial<Record<Profile, string>> = {};
  for (const profile of profiles) {
    const capabilities = new Set(PROFILES[profile].capabilities);
    const sourceEntry = portable?.entries?.[profile];
    for (const capability of new Set(sourceEntry?.requires ?? portable?.requires)) {
      if (!capabilities.has(capability))
        add('capability-missing', `${profile} does not provide required capability "${capability}".`, profile);
    }
    const render = portable?.render[profile] ?? portable?.render.default;
    if (render && !capabilities.has(render.api))
      add('renderer-unavailable', `Rendering API "${render.api}" is unavailable on ${profile}.`, profile);
    if (!capabilities.has('dom')) entries[profile] = sourceEntry?.entry ?? 'src/main.ts';
    if (profile !== 'web' && (!saveSchema.success || saveSchema.data === undefined))
      add('save-schema-missing', `Declare a saveSchema version for ${profile}.`, profile);
    if (inputs.success) checkPad(profile, inputs.data, sets, portable?.pad, add);
    findings.push(...checkPortableBudget(root, profile, portable?.budgets?.[profile]));
  }
  const needsMigration = migratesFrom.data !== undefined;
  if (
    !migratesFrom.success ||
    (needsMigration && (saveSchema.data === undefined || migratesFrom.data !== saveSchema.data - 1))
  )
    add('save-migration-invalid', 'migratesFrom must identify the save schema immediately before saveSchema.');
  findings.push(
    ...checkPortableSource(root, {
      sim: portable?.sim ?? [],
      entries,
      scoreboards: new Set((scoreboards.data ?? []).map((board) => board.key)),
      needsMigration,
    }),
  );
  return { ok: findings.every((finding) => finding.severity !== 'error'), profiles, findings };
}
