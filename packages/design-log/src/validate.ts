import type { ControlDecl, DesignDoc, EditorCommand, Patch } from '@ogm/contracts';
import { validateValue } from '@ogm/contracts/editor-value';

import { canonical } from './canonical.js';

export { validateValue, type ValueValidationResult } from '@ogm/contracts/editor-value';

export const MAX_PATCH_BYTES = 256 * 1024;

export type ValidationError = { path: string; code: string };
export type ValidationResult = { ok: true } | { ok: false; errors: ValidationError[] };

export class PatchTooLargeError extends RangeError {
  readonly bytes: number;

  constructor(bytes: number) {
    super(`patches are ${bytes} bytes; maximum is ${MAX_PATCH_BYTES}`);
    this.name = 'PatchTooLargeError';
    this.bytes = bytes;
  }
}

/** Sums of steps such as 0.1 are not exact. */
const TOLERANCE = 1e-9;

/** What the commands leave out of step: a value past the one it must stay below, a curve of the wrong length. */
function linkErrors(
  controls: readonly ControlDecl[],
  doc: DesignDoc,
  commands: readonly EditorCommand[],
  after?: DesignDoc,
): ValidationError[] {
  const touched = new Map<string, { index: number; value?: unknown }>();
  commands.forEach((command, index) => {
    if (command.op === 'invoke' || command.targets !== 'global') return;
    /* A reset goes back to what the build has, which only the design after it knows. */
    if (command.op === 'reset' && !after) return;
    const value = command.op === 'set' ? command.value : after?.globals[command.control];
    touched.set(command.control, { index, value });
  });
  const byId = new Map(controls.map((control) => [control.id, control]));
  const valueOf = (control: ControlDecl) =>
    (touched.has(control.id) ? touched.get(control.id)!.value : doc.globals[control.id]) ?? control.default;
  return controls.flatMap((control) => {
    const { widget, below } = control;
    const length = widget.kind === 'curve' && typeof widget.length !== 'number' ? widget.length.control : undefined;
    return [below?.control, length].flatMap((id) => {
      const other = id === undefined ? undefined : byId.get(id);
      const at = touched.get(control.id) ?? (other && touched.get(other.id));
      if (!other || !at) return [];
      const [value, limit] = [valueOf(control), valueOf(other)];
      const isApart =
        id === length
          ? Array.isArray(value) && value.length !== limit
          : Number(value) + (below?.by ?? 0) > Number(limit) + TOLERANCE;
      return isApart
        ? [{ path: `commands.${at.index}.value`, code: id === length ? 'value_length' : 'value_below' }]
        : [];
    });
  });
}

/** `after` is the design once all commands are done. Only with it does a `reset` have a value to compare. */
export function validateCommands(
  controls: readonly ControlDecl[],
  doc: DesignDoc,
  commands: readonly EditorCommand[],
  after?: DesignDoc,
): ValidationResult {
  const byId = new Map(controls.map((control) => [control.id, control]));
  const errors: ValidationError[] = [];

  commands.forEach((command, commandIndex) => {
    if (command.op === 'invoke') return;
    const control = byId.get(command.control);
    if (control === undefined) {
      errors.push({ path: `commands.${commandIndex}.control`, code: 'control_unknown' });
      return;
    }
    if (command.targets === 'global') {
      if (control.scope !== 'global') errors.push({ path: `commands.${commandIndex}.targets`, code: 'scope' });
    } else {
      if (control.scope === 'global') errors.push({ path: `commands.${commandIndex}.targets`, code: 'scope' });
      command.targets.forEach((target, targetIndex) => {
        if (doc.entities[target] === undefined) {
          errors.push({ path: `commands.${commandIndex}.targets.${targetIndex}`, code: 'target_unknown' });
        }
      });
    }
    if (command.op === 'set') {
      const result = validateValue(control, command.value);
      if (!result.ok) errors.push({ path: `commands.${commandIndex}.value`, code: `value_${result.reason}` });
    }
  });
  errors.push(...linkErrors(controls, doc, commands, after));

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Path keys immer refuses to patch through.
const RESERVED_PATH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Immer's value clone assigns an own `__proto__` key as the prototype, so the applied value is no longer plain JSON.
function hasProtoKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasProtoKey);
  if (!isRecord(value)) return false;
  return Object.keys(value).some((key) => key === '__proto__' || hasProtoKey(value[key]));
}

export function validatePatches(patches: readonly Patch[]): ValidationResult {
  const bytes = new TextEncoder().encode(canonical(patches)).byteLength;
  if (bytes > MAX_PATCH_BYTES) throw new PatchTooLargeError(bytes);

  const errors: ValidationError[] = [];
  patches.forEach((patch, index) => {
    const path = patch.path;
    const errorPath = `patches.${index}.path`;
    if ((patch.op === 'add' || patch.op === 'replace') && !Object.hasOwn(patch, 'value')) {
      errors.push({ path: `patches.${index}.value`, code: 'value_required' });
      return;
    }
    if (!Array.isArray(path) || (path[0] !== 'globals' && path[0] !== 'entities')) {
      errors.push({ path: errorPath, code: 'path_root' });
      return;
    }
    if (path.some((part) => RESERVED_PATH_KEYS.has(String(part)))) {
      errors.push({ path: errorPath, code: 'reserved_key' });
      return;
    }
    if (hasProtoKey(patch.value)) {
      errors.push({ path: `patches.${index}.value`, code: 'reserved_key' });
      return;
    }
    if (path[0] === 'entities') {
      if (typeof path[1] === 'number' || (path.length === 1 && Array.isArray(patch.value))) {
        errors.push({ path: errorPath, code: 'array_entities' });
        return;
      }
    }
    if (path.length === 1 && (patch.op === 'remove' || !isRecord(patch.value))) {
      errors.push({ path: errorPath, code: 'required_root' });
    }
  });
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}
