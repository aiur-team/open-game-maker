import type { Envelope, GameToHost } from '@ogm/contracts/bridge';
import { SDK_PROTOCOL } from '@ogm/contracts/bridge-limits';

type ObjectValue = Record<string, unknown>;
type Validate = (value: ObjectValue, message: Envelope<string, ObjectValue>) => boolean;

function object(value: unknown): value is ObjectValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, maximum: number, minimum = 1): value is string {
  return typeof value === 'string' && value.length >= minimum && value.length <= maximum;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const natural = (value: unknown): value is number => finite(value) && Number.isSafeInteger(value) && value >= 0;
const nonnegative = (value: unknown): value is number => finite(value) && value >= 0;
const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);
const own = (value: ObjectValue, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const layout = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value);
const bool = (value: unknown) => typeof value === 'boolean';

function controlSet(value: unknown): boolean {
  return (
    object(value) &&
    ['stick', 'two-stick', 'dpad', 'tap'].includes(String(value.layout)) &&
    optional(value.stick, (action) => text(action, 32)) &&
    optional(value.secondStick, (action) => text(action, 32)) &&
    optional(value.secondStickTap, (action) => text(action, 32)) &&
    Array.isArray(value.buttons) &&
    value.buttons.length <= 5 &&
    value.buttons.every((button) => object(button) && text(button.action, 32))
  );
}

function ready(value: ObjectValue): boolean {
  const manifest = value.manifest;
  if (value.protocol !== SDK_PROTOCOL || !object(manifest) || !Array.isArray(value.marks)) return false;
  const { inputs, presentation, palette } = manifest;
  return (
    text(manifest.id, 64) &&
    text(manifest.sdk, 64) &&
    text(manifest.title, 80) &&
    object(inputs) &&
    object(inputs.actions) &&
    Object.entries(inputs.actions).every(
      ([name, kind]) => text(name, 32) && ['axis', 'stick', 'button'].includes(String(kind)),
    ) &&
    optional(
      inputs.controls,
      (sets) => object(sets) && Object.entries(sets).every(([name, set]) => layout(name) && controlSet(set)),
    ) &&
    object(presentation) &&
    object(presentation.minLogical) &&
    finite(presentation.minLogical.w) &&
    presentation.minLogical.w > 0 &&
    finite(presentation.minLogical.h) &&
    presentation.minLogical.h > 0 &&
    ['landscape', 'portrait', 'any'].includes(String(presentation.orientation)) &&
    ['responsive', 'fixed'].includes(String(presentation.fit)) &&
    typeof manifest.view === 'string' &&
    (manifest.dimension === '2d' || manifest.dimension === '3d') &&
    Array.isArray(manifest.capabilities) &&
    manifest.capabilities.every((capability) => typeof capability === 'string') &&
    object(palette) &&
    Array.isArray(palette.categories) &&
    Array.isArray(palette.items) &&
    Array.isArray(manifest.tools) &&
    object(manifest.gizmos) &&
    optional(manifest.saves, bool) &&
    value.marks.every(
      (mark) => Array.isArray(mark) && mark.length === 2 && typeof mark[0] === 'string' && finite(mark[1]),
    ) &&
    optional(value.firstFrameSignal, bool) &&
    optional(value.reportCaptureAsync, bool) &&
    optional(value.startupHold, bool)
  );
}

function save(value: unknown): boolean {
  return (
    object(value) &&
    natural(value.saveSchemaVersion) &&
    own(value, 'data') &&
    optional(
      value.thumbnail,
      (thumbnail) => text(thumbnail, 32_768) && /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(thumbnail),
    )
  );
}

function scoreRequest(value: ObjectValue): boolean {
  return text(value.requestId, 64) && text(value.board, 64);
}

const incoming = {
  ready,
  'save.write': (value) => save(value),
  'save.restored': ({ save: snapshot }) => optional(snapshot, save),
  'lifecycle.suspend.ack': (_value, message) => text(message.replyTo, 64),
  'host.pause': () => true,
  'host.pause.visible': ({ visible }) => bool(visible),
  'host.root': () => true,
  'host.back': ({ enabled, label }) => bool(enabled) && optional(label, (value) => text(value, 80)),
  'host.controls': ({ layout: name, badges }) =>
    layout(name) &&
    optional(
      badges,
      (counts) =>
        object(counts) &&
        Object.entries(counts).every(([action, count]) => text(action, 32) && natural(count) && count <= 999),
    ),
  'load.frame': () => true,
  'load.progress': (value) =>
    ['boot', 'ready', 'stream'].includes(String(value.phase)) &&
    [value.loaded, value.total, value.cachedBytes].every(nonnegative),
  'load.done': (value) =>
    [value.ms, value.fetchedBytes, value.cachedBytes].every(nonnegative) &&
    [value.fetchedFiles, value.cachedFiles].every(natural) &&
    (value.persisted === null || bool(value.persisted)) &&
    optional(value.usage, nonnegative) &&
    optional(value.quota, nonnegative),
  event: ({ kind, ...value }) =>
    ['achievement', 'analytics', 'checkpoint'].includes(String(kind)) && own(value, 'payload'),
  fault: ({ kind, message, stack }) =>
    ['error', 'rejection', 'csp', 'asset', 'webgl'].includes(String(kind)) &&
    text(message, 500, 0) &&
    optional(stack, (value) => text(value, 4000, 0)),
  error: ({ code, message }) => text(code, 64) && typeof message === 'string',
  'score.submit': (value) =>
    scoreRequest(value) &&
    natural(value.value) &&
    optional(value.player, (player) => text(player, 12)) &&
    optional(
      value.run,
      (run) =>
        object(run) &&
        optional(run.durationMs, natural) &&
        optional(run.mode, (mode) => text(mode, 64, 0)) &&
        optional(run.seed, (seed) => finite(seed) && Number.isSafeInteger(seed)),
    ),
  'score.query': (value) =>
    scoreRequest(value) &&
    (value.kind === 'top' || value.kind === 'best') &&
    optional(value.scope, (scope) => ['mine', 'device', 'household'].includes(String(scope))) &&
    optional(value.limit, (limit) => natural(limit) && limit >= 1 && limit <= 50),
  'net.room.join': ({ requestId, invite }) => text(requestId, 64) && text(invite, 2048),
} satisfies Record<string, Validate>;

export type NativeIncoming = Extract<GameToHost, { t: keyof typeof incoming }>;
export const nativeIncomingKinds = Object.keys(incoming);

function envelope(raw: unknown): Envelope<string, ObjectValue> | undefined {
  if (
    !object(raw) ||
    raw.v !== 1 ||
    !text(raw.id, 64) ||
    !text(raw.t, 64) ||
    !object(raw.payload) ||
    !optional(raw.replyTo, (id) => text(id, 64)) ||
    Object.keys(raw).some((key) => !['v', 'id', 't', 'payload', 'replyTo'].includes(key))
  )
    return undefined;
  return raw as Envelope<string, ObjectValue>;
}

export function validateNativeHello(raw: unknown): boolean {
  const message = envelope(raw);
  return message?.t === 'hello' && message.payload.protocol === SDK_PROTOCOL;
}

export function validateNativeMessage(raw: unknown): NativeIncoming | null {
  const message = envelope(raw);
  if (!message || !own(incoming, message.t)) return null;
  const check: Validate = incoming[message.t as keyof typeof incoming];
  return check(message.payload, message) ? (message as NativeIncoming) : null;
}

/** Accept the envelope of a network message only so that the Player can discard it silently. */
export function ignoreNativeNetworkMessage(raw: unknown): Envelope<string, unknown> | null {
  const message = envelope(raw);
  return message?.t.startsWith('net.') && message.t !== 'net.room.join' ? message : null;
}
