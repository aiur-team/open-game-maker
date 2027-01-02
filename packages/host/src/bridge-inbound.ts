import {
  gameHelloSchema,
  gameToHostSchema,
  type Envelope,
  type GameToHost,
  type HostToGame,
} from '@ogm/contracts/bridge';
import { editorProblems, gameManifestSchema } from '@ogm/contracts/game';
import { z } from 'zod';
import type { Role } from './bridge.js';

export function canApply(role: Role): boolean {
  return role === 'owner' || role === 'editor';
}

export function blocksPrivateHostMessage(type: HostToGame['t'], message: HostToGame): boolean {
  return (
    type.startsWith('net.') ||
    type.startsWith('test.') ||
    type === 'report.capture' ||
    type === 'capture.still' ||
    type === 'editor.picture' ||
    type.startsWith('mode:') ||
    type === 'scene.apply' ||
    (message.t === 'mode.set' && message.payload.mode === 'edit')
  );
}

export function blocksPrivateGameMessage(type: GameToHost['t']): boolean {
  return (
    type === 'event' ||
    type === 'fault' ||
    type === 'audio.relay' ||
    type === 'report.captured' ||
    type === 'capture.frame' ||
    type === 'editor.pictured' ||
    type === 'test.result' ||
    /^(?:net\.|host\.external\.)/u.test(type)
  );
}

/** A game that fails on one of these stands still or misses its match: only loading it again helps. */
export const neededMessages = new Set<HostToGame['t']>([
  'lifecycle.resume',
  'mode.set',
  'net.recovery',
  'net.resume',
  'net.start',
]);

/**
 * One message was lost, or the game could not handle it, and the game itself runs on. As an error this would put
 * "Try again" over the running game for good, so the app gets a fault: reported, but nothing covers the game.
 */
export function survivedAsFault(message: GameToHost, needed: ReadonlySet<string>): GameToHost {
  if (message.t !== 'error') return message;
  const { v, id, replyTo } = message;
  const { code, message: text } = message.payload;
  const lost = code === 'dropped';
  if (!lost && (code !== 'runtime_failed' || replyTo === undefined || needed.has(replyTo))) return message;
  // Telemetry sends each text once: name the limits that lost messages, without their running counts.
  const detail = (lost && text.match(/\w+(?==[1-9])/gu)?.join(' ')) || text;
  return { v, id, t: 'fault', payload: { kind: 'error', message: `${code}: ${detail}`.slice(0, 500) } };
}

const readyPadEnvelope = z.looseObject({
  t: z.literal('ready'),
  payload: z.looseObject({
    manifest: z.looseObject({
      portable: z.looseObject({ pad: z.record(z.string(), z.unknown()) }),
    }),
  }),
});
export const ignoredStartBindings = Symbol('ignoredStartBindings');
export type InboundEnvelope = Envelope<string, unknown> & { [ignoredStartBindings]?: string[] };

export const editorMessages = new Set<HostToGame['t']>([
  'design.apply',
  'hd2d.apply',
  'mode.set',
  'editor.action',
  'editor.scene.load',
  'editor.scene.here',
  'editor.scene.check',
  'editor.pool',
  'editor.trail',
  'editor.arena',
  'editor.test',
  'editor.time',
  'editor.mark',
  'editor.start',
  'editor.lines',
  'editor.line.show',
  'editor.picture',
  'mode:edit',
  'mode:play',
  'scene.apply',
]);

const readyManifestEnvelope = z.looseObject({
  payload: z.looseObject({ manifest: z.looseObject({}) }),
});

/**
 * The schema drops an editor declaration it can't read, so the game still plays. What was wrong with it goes along in
 * the manifest as `editorProblem`, for the people who can edit the game.
 */
function withEditorProblem(message: InboundEnvelope | null, raw: unknown): InboundEnvelope | null {
  if (message?.t !== 'ready') return message;
  const { manifest } = (message as Extract<GameToHost, { t: 'ready' }>).payload;
  const sent = readyManifestEnvelope.safeParse(raw).data?.payload.manifest;
  const isDropped = (['editorCategories', 'editor'] as const).some(
    (part) => sent?.[part] !== undefined && manifest[part] === undefined,
  );
  const problem = isDropped ? editorProblems(sent, sent?.controls)[0] : undefined;
  if (problem) manifest.editorProblem = `${problem.path}: ${problem.message}`;
  else delete manifest.editorProblem;
  return message;
}

export const parseInbound = (raw: unknown) => withEditorProblem(readInbound(raw), raw);

function readInbound(raw: unknown): InboundEnvelope | null {
  const message = gameToHostSchema.safeParse(raw);
  if (message.success && (message.data.t !== 'ready' || message.data.payload.manifest.portable)) {
    return message.data;
  }
  // The wire schema drops invalid optional fields. Inspect the original pad before losing its valid bindings.
  const ready = readyPadEnvelope.safeParse(raw);
  if (ready.success) {
    const { payload } = ready.data;
    const { manifest } = payload;
    const { portable } = manifest;
    const startActions = Object.keys(portable.pad).filter((action) => portable.pad[action] === 'start');
    if (startActions.length) {
      const pad = { ...portable.pad };
      // Validate the action names and other values with a legal placeholder before removing Start.
      for (const action of startActions) pad[action] = 'south';
      if (gameManifestSchema.shape.portable.safeParse({ ...portable, pad }).success) {
        for (const action of startActions) delete pad[action];
        const recovered = gameToHostSchema.safeParse({
          ...ready.data,
          payload: { ...payload, manifest: { ...manifest, portable: { ...portable, pad } } },
        });
        if (recovered.success) return { ...recovered.data, [ignoredStartBindings]: startActions };
      }
    }
  }
  if (message.success) return message.data;
  const hello = gameHelloSchema.safeParse(raw);
  return hello.success ? hello.data : null;
}
