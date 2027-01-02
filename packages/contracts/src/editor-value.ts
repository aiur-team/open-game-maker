import { lockAssetIdSchema } from './assets.js';
import { readControllerLayout } from './controller.js';
import type { ValueDecl, Widget } from './game-editor.js';
import { looksSchema } from './looks.js';

type Reason = 'type' | 'range' | 'option' | 'duplicate';
export type ValueValidationResult = { ok: true } | { ok: false; reason: Reason };

type Kind<K extends Widget['kind']> = Extract<Widget, { kind: K }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validStep(value: number, minimum: number, step: number | undefined): boolean {
  if (step === undefined) return true;
  const units = (value - minimum) / step;
  return Math.abs(units - Math.round(units)) < 1e-9;
}

/** Two ends or a curve: every number within the widget's bounds and on its steps. */
function areNumbers(
  widget: { min: number; max: number; step?: number },
  values: readonly unknown[],
): Reason | undefined {
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) return 'type';
  const isIn = (value: number) =>
    value >= widget.min && value <= widget.max && validStep(value, widget.min, widget.step);
  return (values as number[]).every(isIn) ? undefined : 'range';
}

function curveProblem(widget: Kind<'curve'>, value: unknown): Reason | undefined {
  if (!Array.isArray(value) || value.length === 0) return 'type';
  const problem = areNumbers(widget, value);
  if (problem) return problem;
  /* How many a length control asks for is a question about the whole design, not about this value. */
  if (typeof widget.length === 'number' && value.length !== widget.length) return 'range';
  const isShaped = (value as number[]).every((next, index) => {
    const previous = index === 0 ? next : (value as number[])[index - 1]!;
    return !widget.shape || (widget.shape === 'rising' ? next >= previous : next <= previous);
  });
  return isShaped ? undefined : 'range';
}

/** The number of rows is fixed: a game reads them by place. Keys that are no column belong to the game. */
function tableProblem(widget: Kind<'table'>, rows: unknown, own: unknown): Reason | undefined {
  if (!Array.isArray(rows) || !rows.every(isRecord)) return 'type';
  if (Array.isArray(own) && rows.length !== own.length) return 'range';
  if (rows.some((row) => typeof row[widget.rowLabel] !== 'string')) return 'type';
  for (const { key, widget: column, share } of widget.columns) {
    for (const row of rows) {
      const result = validateValue({ widget: column, default: undefined }, row[key]);
      if (!result.ok) return result.reason;
    }
    if (share && rows.length && rows.every((row) => row[key] === 0)) return 'range';
  }
  return undefined;
}

const LINE_BREAK = /[\n\r\u2028\u2029]/;

/**
 * Only the lines a person changed, each a text or a text with who says it. A line the game no longer has is kept: a later
 * build may have it again.
 */
function linesProblem(widget: Kind<'lines'>, value: unknown): Reason | undefined {
  if (!isRecord(value)) return 'type';
  const lines = Object.entries(value);
  const problems = lines.map(([id, line]): Reason | undefined => {
    const { text, speaker, ...others } = isRecord(line) ? line : { text: line, speaker: undefined };
    if (typeof text !== 'string' || Object.keys(others).length) return 'type';
    if (speaker !== undefined && typeof speaker !== 'string') return 'type';
    const isLine =
      id.length > 0 &&
      id.length <= 120 &&
      text === text.trim() &&
      text.length > 0 &&
      text.length <= widget.maxLength &&
      !LINE_BREAK.test(text) &&
      (speaker === undefined || (speaker.length > 0 && speaker.length <= 80));
    return isLine ? undefined : 'range';
  });
  if (problems.includes('type')) return 'type';
  return lines.length <= 1000 && !problems.includes('range') ? undefined : 'range';
}

const MAX_LIGHTS = 40;
const MAX_LIGHT_BYTES = 16 * 1024;
/** A design goes to the game in one message, which also holds the change itself: twice this must fit in it. */
const MAX_LIGHTS_BYTES = 96 * 1024;

/** Documents by scene id. What is in one is the SDK's to read: a game keeps running with one it can't. */
function lightsProblem(value: unknown): Reason | undefined {
  if (!isRecord(value) || !Object.values(value).every(isRecord)) return 'type';
  const bytes = (part: unknown) => new TextEncoder().encode(JSON.stringify(part)).byteLength;
  const isLight = ([id, doc]: [string, unknown]) => id.length > 0 && id.length <= 64 && bytes(doc) <= MAX_LIGHT_BYTES;
  const lights = Object.entries(value);
  return lights.length <= MAX_LIGHTS && lights.every(isLight) && bytes(value) <= MAX_LIGHTS_BYTES ? undefined : 'range';
}

const answer = (reason: Reason | undefined): ValueValidationResult => (reason ? { ok: false, reason } : { ok: true });

/** Whether a value fits its declaration. The editor, the API and a game's build all ask here. */
export function validateValue(decl: Pick<ValueDecl, 'widget' | 'default'>, value: unknown): ValueValidationResult {
  const widget = decl.widget;
  switch (widget.kind) {
    case 'slider':
      if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, reason: 'type' };
      if (value < widget.min || value > widget.max || !validStep(value, widget.min, widget.step)) {
        return { ok: false, reason: 'range' };
      }
      return { ok: true };
    case 'count':
      if (typeof value !== 'number' || !Number.isInteger(value)) return { ok: false, reason: 'type' };
      return value < widget.min || value > widget.max ? { ok: false, reason: 'range' } : { ok: true };
    case 'toggle':
      return typeof value === 'boolean' ? { ok: true } : { ok: false, reason: 'type' };
    case 'choice':
      if (typeof value !== 'string') return { ok: false, reason: 'type' };
      return widget.options.some((option) => option.value === value) ? { ok: true } : { ok: false, reason: 'option' };
    case 'choices': {
      if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string'))
        return { ok: false, reason: 'type' };
      const known = new Set(widget.options.map((option) => option.value));
      if (!value.every((entry) => known.has(entry))) return { ok: false, reason: 'option' };
      return answer(new Set(value).size === value.length ? undefined : 'duplicate');
    }
    case 'range':
      if (!Array.isArray(value) || value.length !== 2) return { ok: false, reason: 'type' };
      return answer(areNumbers(widget, value) ?? (value[0] <= value[1] ? undefined : 'range'));
    case 'table':
      return answer(tableProblem(widget, value, decl.default));
    case 'curve':
      return answer(curveProblem(widget, value));
    case 'lines':
      return answer(linesProblem(widget, value));
    case 'color':
      if (typeof value !== 'string') return { ok: false, reason: 'type' };
      return widget.palette === undefined || widget.palette.includes(value)
        ? { ok: true }
        : { ok: false, reason: 'option' };
    case 'text':
      if (typeof value !== 'string') return { ok: false, reason: 'type' };
      return value.length <= widget.maxLength ? { ok: true } : { ok: false, reason: 'range' };
    case 'asset':
      if (widget.list) {
        const isPool = Array.isArray(value) && value.every((pick) => isPick(pick, widget.assetKind));
        if (!isPool) return { ok: false, reason: 'type' };
        const different = new Set(value.map(({ id, clip }) => JSON.stringify([id, clip])));
        return different.size === value.length ? { ok: true } : { ok: false, reason: 'duplicate' };
      }
      // `null` is a music or effect slot that plays nothing. An animation slot always has a pick.
      return isPick(value, widget.assetKind) || (value === null && widget.assetKind !== 'animation')
        ? { ok: true }
        : { ok: false, reason: 'type' };
    case 'looks':
      // A kind this build does not have is kept: a later build may have it again.
      return looksSchema.safeParse(value).success ? { ok: true } : { ok: false, reason: 'type' };
    case 'hd2d':
      return answer(lightsProblem(value));
    case 'controller':
      return answer(value === null || readControllerLayout(value) ? undefined : 'type');
    default:
      return { ok: true };
  }
}

type AssetKind = Kind<'asset'>['assetKind'];

/** One catalogue pick: an asset, and for an animation the clip to play. */
function isPick(value: unknown, kind: AssetKind): boolean {
  if (!isRecord(value) || !lockAssetIdSchema.safeParse(value.id).success) return false;
  if (Object.keys(value).some((key) => key !== 'id' && key !== 'clip')) return false;
  const { clip } = value;
  return kind === 'animation' ? typeof clip === 'string' && clip.length > 0 && clip.length <= 200 : clip === undefined;
}
