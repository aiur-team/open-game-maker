import { z } from 'zod';

import { loadPhaseSchema, tierSchema } from './assets.js';
import { GameFault } from './telemetry.js';
import { REPORT_CAPTURE_MAX_CHARS } from './reports.js';
export { REPORT_CAPTURE_MAX_CHARS, REPORT_CAPTURE_MAX_DIMENSION } from './reports.js';
import {
  arenaPlacementSchema,
  builtGameManifestSchema,
  compatibleManifestField,
  gameManifestSchema,
  ownedDataSchema,
  poseSchema,
  targetRefSchema,
  wasmRuntimeSchema,
} from './game.js';
import {
  actionFrameSchema,
  controlsLayoutSchema,
  hostControlSetSchema,
  hostTouchIconSchema,
  insetsSchema,
  MAX_PLAYERS,
} from './input.js';
import {
  authorityModeSchema,
  netEventPayloadSchema,
  netChecksumPayloadSchema,
  netInputsPayloadSchema,
  netRecoveryPayloadSchema,
  netRecoveryRequestPayloadSchema,
  netSeatSchema,
  netStartSchema,
  netStatePayloadSchema,
} from './net.js';
import { patchSchema } from './patch.js';
import { textEntryKindSchema } from './portable.js';
import { ScoreEntryInputSchema, ScoreRowSchema, ScoreScopeSchema, ScoreSubmitResultSchema } from './scores.js';

export { patchSchema, type Patch } from './patch.js';

/** Wire-protocol major; separate from the npm version. */
export const SDK_PROTOCOL = 1;
/** Host-side caps the OGM-021 bridge enforces; saves are routed separately. */
export const BRIDGE_MAX_BYTES = 262_144;
export const BRIDGE_MAX_MSGS_PER_S = 120;
/** A 64 KiB snapshot or event, base64-encoded (the wire is a JSON string). */
export const NET_DATA_MAX_CHARS = Math.ceil(65_536 / 3) * 4;

export type Envelope<T extends string, P> = { v: 1; id: string; t: T; payload: P; replyTo?: string };

const messageId = z.string().min(1).max(64);

/**
 * One bridge message. The envelope is strict; payload objects are loose so clients ignore
 * unknown fields. `replyTo` names the `id` of an earlier message (`test.*` → `test.result`);
 * that ordering is checked by the bridge runtime, not here.
 */
export function envelope<T extends string, P extends z.ZodType>(t: T, payload: P) {
  return z.strictObject({
    v: z.literal(1),
    id: messageId,
    t: z.literal(t),
    payload,
    replyTo: messageId.optional(),
  });
}

/*
 * Copied from T07 §4.1, owned by OGM-050 (`room.ts`). Copy, never import, so engine packages
 * stay free of room code; `test/bridge.test.ts` asserts the emitted shapes stay equal.
 * Strict, so a `text` key fails.
 */
export const inputFrameSchema = z.strictObject({
  seq: z.number().int().min(0),
  tick: z.number().int().min(0),
  axes: z.array(z.number()).max(8),
  buttons: z.number().int().min(0),
});
export type InputFrame = z.infer<typeof inputFrameSchema>;

export const phaseSchema = z.enum(['editing', 'migrating', 'playing', 'pausedForHost', 'ended']);
export type Phase = z.infer<typeof phaseSchema>;

const empty = z.looseObject({});
const textEntryLength = 256;
const webpData = z
  .string()
  .max(32_768)
  .regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/u);
const netData = z.string().max(NET_DATA_MAX_CHARS);
const netSnapshot = z.looseObject({ seq: z.number().int().min(0), tick: z.number().int().min(0), data: netData });
const netEvent = z.looseObject({ seq: z.number().int().min(0), data: netData });
const scoreboardKey = z.string().min(1).max(64);
const save = z.looseObject({
  saveSchemaVersion: z.number().int().min(0),
  data: z.unknown(),
  thumbnail: webpData.optional(),
});
const testRestore = z.looseObject({ save, tick: z.number().int().nonnegative().optional() });
const playMode = z.enum(['play', 'edit']);
const testMs = z.looseObject({ ms: z.number().min(0) });
const cameraCommand = z.looseObject({ mode: z.enum(['follow', 'free']), target: z.string().min(1).optional() });
const placementResult = z.discriminatedUnion('ok', [
  z.looseObject({ ok: z.literal(true) }),
  z.looseObject({ ok: z.literal(false), reason: z.string().max(200) }),
]);

export const hostToGameSchema = z
  .discriminatedUnion('t', [
    envelope(
      'hello',
      z.looseObject({
        protocol: z.number().int().min(1),
        capabilities: z.array(z.string()),
        mode: z.enum(['play', 'edit', 'test']),
        build: z.enum(['draft', 'test', 'published']),
        startupHold: z.boolean().optional(),
        playerIndex: z
          .number()
          .int()
          .min(0)
          .max(MAX_PLAYERS - 1),
        tier: tierSchema.optional(),
      }),
    ),
    envelope('navigation.back', empty),
    envelope('navigation.menuResume', empty),
    envelope('lifecycle.pause', empty),
    envelope('lifecycle.resume', empty),
    envelope('lifecycle.suspend', empty),
    envelope('host.quit', empty),
    envelope('host.textEntry.result', z.looseObject({ value: z.string().max(textEntryLength).nullable() })).extend({
      replyTo: messageId,
    }),
    envelope(
      'capture.still',
      z.looseObject({
        offsetMs: z.union([z.literal(0), z.literal(5_000), z.literal(10_000)]),
        fresh: z.literal(true).optional(),
      }),
    ),
    envelope('lifecycle.dispose', empty),
    envelope('net.room.detached', empty),
    envelope(
      'net.room.result',
      z.looseObject({
        requestId: messageId,
        ok: z.boolean(),
        invite: z.string().max(2048).optional(),
        error: z.string().max(128).optional(),
      }),
    ),
    envelope('mode.set', z.looseObject({ mode: playMode })),
    envelope('mode:edit', empty),
    envelope('mode:play', empty),
    /** A complete scene snapshot; the game validates its contents before applying it. */
    envelope('scene.apply', z.looseObject({ doc: z.unknown() })),
    /** The run-start sheet closed: `play` when the player pressed Play, false when they backed out. */
    envelope('run.options.closed', z.looseObject({ play: z.boolean() })),
    /** Host-validated effective design; the host checks the sender's role before forwarding. */
    envelope(
      'design.apply',
      z.looseObject({ rev: z.number().int().min(0), doc: z.unknown(), patches: z.array(patchSchema) }),
    ),
    envelope('editor.action', z.looseObject({ id: z.string().min(1).max(64) })),
    envelope(
      'editor.arena',
      z.looseObject({
        phase: z.enum(['edit', 'play', 'reset', 'close']),
        layout: z.array(arenaPlacementSchema).max(500),
        operationId: messageId.optional(),
      }),
    ),
    envelope('editor.select', z.looseObject({ ids: z.array(z.string()) })),
    /** Normalized 0..1 of the frame. */
    envelope('editor.pick', z.looseObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })),
    /** Ask the game to project a normalized frame point onto its editable surface. */
    envelope(
      'editor.project',
      z.looseObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), prefab: z.string().min(1).optional() }),
    ),
    envelope('editor.validatePlacement', z.looseObject({ prefab: z.string(), pose: poseSchema })),
    /**
     * Presence, not design state: any role may send it. `follow` tracks `target` (an entity id; the game's
     * default player when absent); `free` is the editor pan/zoom. Edit mode only; play mode keeps the play rig.
     */
    envelope('editor.camera', cameraCommand),
    /**
     * The editor's HD-2D document for the running scene (`Hd2dSceneConfig`, which the game validates), and the weather
     * to preview it in. The game re-renders through its own HD-2D, so what the editor shows is what plays.
     */
    envelope('hd2d.apply', z.looseObject({ doc: z.unknown(), weather: z.string().min(1).max(64).optional() })),
    /** Host pad + touch overlay. */
    envelope('input.frame', actionFrameSchema),
    envelope(
      'viewport',
      z.looseObject({
        w: z.number().min(0),
        h: z.number().min(0),
        dpr: z.number().positive(),
        orientation: z.enum(['landscape', 'portrait']),
        safe: insetsSchema,
        controlsInset: insetsSchema.optional(),
      }),
    ),
    envelope(
      'settings',
      z.looseObject({
        mute: z.boolean(),
        volume: z.number().min(0).max(1),
        musicVolume: z.number().min(0).max(1).optional(),
        haptics: z.boolean().optional(),
        touchSide: z.enum(['left', 'right']).optional(),
        gameOptions: z
          .record(z.string(), z.union([z.boolean(), z.string().describe('Text option value'), z.number()]))
          .optional(),
        keyboardBindings: z.record(z.string().min(1).max(64), z.string().min(1).max(64)).optional(),
        textScale: z.number().positive(),
        reduceMotion: z.boolean(),
        reduceFlash: z.boolean().optional(),
        shakeStrength: z.number().min(0).max(1).optional(),
        effectIntensity: z.number().min(0).max(1).optional(),
      }),
    ),
    envelope('save.restore', save),
    /** Serialize now for a named snapshot (#2330); the game answers `save.captured`, or an `error` when it cannot. */
    envelope('save.capture', empty),
    envelope(
      'score.result',
      z.looseObject({
        requestId: messageId,
        ok: z.boolean(),
        submit: ScoreSubmitResultSchema.loose().optional(),
        rows: z.array(ScoreRowSchema.loose()).max(50).optional(),
        error: z.string().max(128).optional(),
      }),
    ),
    envelope('report.capture', empty),
    envelope(
      'net.players',
      z.looseObject({
        local: z.number().int().min(0),
        players: z
          .array(
            z.looseObject({
              playerIndex: z
                .number()
                .int()
                .min(0)
                .max(MAX_PLAYERS - 1),
              name: z.string().max(80),
              connected: z.boolean(),
            }),
          )
          .max(MAX_PLAYERS),
      }),
    ),
    envelope('net.role', z.looseObject({ role: z.enum(['host', 'peer']) })),
    /** Host only: peers' inputs. */
    envelope(
      'net.input',
      z.looseObject({
        f: inputFrameSchema.extend({
          playerIndex: z
            .number()
            .int()
            .min(0)
            .max(MAX_PLAYERS - 1),
        }),
      }),
    ),
    /** Peers only. */
    envelope('net.snapshot', netSnapshot),
    envelope('net.event', z.union([netEventPayloadSchema, netEvent])),
    /*
     * Netcode v2 (N2 adds the names so both sides type-check; `bridge-forwarding.ts` keeps its v1 cases and drops
     * these until N3 wires room routing).
     */
    envelope('net.mode', z.looseObject({ mode: authorityModeSchema })),
    envelope('net.seats', z.looseObject({ seats: z.array(netSeatSchema).max(MAX_PLAYERS) })),
    envelope(
      'net.primary',
      z.looseObject({
        seat: z
          .number()
          .int()
          .min(0)
          .max(MAX_PLAYERS - 1),
      }),
    ),
    envelope('net.start', netStartSchema),
    envelope(
      'net.start.cancel',
      z.looseObject({
        epoch: z.string().min(1).max(64).optional(),
        reason: z.enum(['seat-offline', 'not-ready']).optional(),
      }),
    ),
    envelope(
      'net.epoch.end',
      z.looseObject({ epoch: z.string().min(1).max(64), tick: z.number().int().nonnegative() }),
    ),
    envelope('net.tick', z.looseObject({ tick: z.number().int().min(0), serverMs: z.number() })),
    envelope(
      'net.clock',
      z.looseObject({ clientMs: z.number(), serverMs: z.number(), rttMs: z.number().nonnegative() }),
    ),
    envelope('net.pause', empty),
    envelope('net.pause.prepare', z.looseObject({ epoch: z.string().min(1), tick: z.number().int().nonnegative() })),
    envelope('net.pause.probe', z.looseObject({ epoch: z.string().min(1) })),
    envelope('net.resume', empty),
    envelope('net.state', netStatePayloadSchema),
    envelope('net.inputs', netInputsPayloadSchema),
    envelope('net.checksum', netChecksumPayloadSchema),
    envelope('net.recovery', netRecoveryPayloadSchema),
    envelope('net.recovery.request', netRecoveryRequestPayloadSchema),
    envelope('net.seat', netSeatSchema),
    envelope('net.transport', z.looseObject({ transport: z.enum(['ws-relay', 'webrtc-mesh', 'webrtc-star']) })),
    envelope('phase', z.looseObject({ phase: phaseSchema })),
    /** `test.*` requests carry an `id` that the matching `test.result` names in `replyTo`. */
    envelope('test.advanceTime', testMs),
    envelope('test.renderAt', testMs),
    envelope('test.renderGameToText', empty),
    envelope('test.renderInfo', empty),
    envelope('test.hitTest', z.looseObject({ nx: z.number(), ny: z.number() })),
    envelope('test.restore', testRestore),
    envelope(
      'test.setSeed',
      z.looseObject({
        seed: z.number().int(),
        state: z.strictObject({ seed: z.number().int().min(0).max(0xffff_ffff), state: z.number().int() }).optional(),
      }),
    ),
    envelope('test.seed', empty),
    envelope('test.inject', actionFrameSchema),
    envelope('test.probes', empty),
    envelope('test.events', z.looseObject({ since: z.number().min(0) })),
  ])
  .meta({ id: 'HostToGame' });
export type HostToGame = z.infer<typeof hostToGameSchema>;

/**
 * A published bundle inlines its manifest, and the cache plan rewrites the build-relative media paths in it to the
 * shared `/a/<sha256>.<ext>` address (#1250), so the handshake accepts either form for the logo and loading images.
 */
const sharedMedia = (extensions: string) => z.string().regex(new RegExp(`^/a/[0-9a-f]{64}\\.(${extensions})$`, 'u'));
const buildLoading = gameManifestSchema.shape.loading.unwrap().shape;
const readyManifestSchema = builtGameManifestSchema.extend({
  wasmRuntime: compatibleManifestField(wasmRuntimeSchema),
  ownedData: compatibleManifestField(ownedDataSchema),
  // Published builds embed their original manifest and cannot be rewritten. New manifests still reject this field.
  inputs: gameManifestSchema.shape.inputs.extend({
    touch: z.literal('self').optional(),
    // A game built on a newer core may declare control keys this web app predates; it plays without them (#2352).
    controls: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/u), hostControlSetSchema).optional(),
    // Likewise an icon this app predates draws the neutral `action` icon (#2395).
    icons: z.record(z.string().min(1).max(32), hostTouchIconSchema).optional(),
  }),
  logo: gameManifestSchema.shape.logo.unwrap().or(sharedMedia('png|webp|svg')).optional(),
  loading: z
    .looseObject({
      portrait: buildLoading.portrait.unwrap().or(sharedMedia('png|webp|avif')).optional(),
      landscape: buildLoading.landscape.or(sharedMedia('png|webp|avif')),
    })
    .optional(),
});

export const gameToHostSchema = z
  .discriminatedUnion('t', [
    envelope('lifecycle.suspend.ack', empty).extend({ replyTo: messageId }),
    envelope(
      'host.textEntry.open',
      z.looseObject({
        kind: textEntryKindSchema,
        maxLength: z.number().int().min(1).max(textEntryLength),
        charset: z.string().min(1).max(textEntryLength).optional(),
        initial: z.string().max(textEntryLength).optional(),
      }),
    ),
    envelope(
      'haptics.pulse',
      z.looseObject({
        pattern: z.union([
          z.enum(['light', 'medium', 'heavy']),
          z.array(z.number().int().min(0).max(100)).min(1).max(5),
        ]),
      }),
    ),
    envelope(
      'ready',
      z.looseObject({
        protocol: z.number().int().min(1),
        manifest: readyManifestSchema,
        marks: z.array(z.tuple([z.string(), z.number()])),
        firstFrameSignal: z.boolean().optional(),
        reportCaptureAsync: z.boolean().optional(),
        reportCaptureFresh: z.boolean().optional(),
        startupHold: z.boolean().optional(),
      }),
    ),
    envelope('load.frame', z.looseObject({})),
    envelope(
      'replay.input',
      z.strictObject({ tick: z.number().int().nonnegative(), frame: actionFrameSchema, applied: z.boolean() }),
    ),
    envelope(
      'load.progress',
      z.looseObject({
        phase: loadPhaseSchema,
        loaded: z.number().min(0),
        total: z.number().min(0),
        cachedBytes: z.number().min(0),
      }),
    ),
    envelope(
      'load.done',
      z.looseObject({
        ms: z.number().min(0),
        fetchedBytes: z.number().min(0),
        cachedBytes: z.number().min(0),
        fetchedFiles: z.number().int().min(0),
        cachedFiles: z.number().int().min(0),
        persisted: z.boolean().nullable(),
        usage: z.number().min(0).optional(),
        quota: z.number().min(0).optional(),
      }),
    ),
    envelope(
      'design.applied',
      z.looseObject({ rev: z.number().int().min(0), result: z.enum(['live', 'restart-scene']) }),
    ),
    envelope('mode.changed', z.looseObject({ mode: playMode, ok: z.boolean(), error: z.string().optional() })),
    envelope('scene.applied', z.looseObject({ ok: z.boolean(), error: z.string().optional() })),
    envelope('editor.picked', z.looseObject({ targets: z.array(targetRefSchema) })),
    envelope(
      'editor.panels.set',
      z.looseObject({
        panels: z
          .array(
            z.looseObject({
              id: z.string().min(1).max(64),
              visible: z.boolean(),
              values: z.record(z.string(), z.unknown()).optional(),
            }),
          )
          .max(6),
      }),
    ),
    envelope('editor.arenaApplied', z.looseObject({ phase: z.enum(['reset', 'close']), operationId: messageId })),
    envelope('editor.arenaInterrupted', z.looseObject({ recovered: z.boolean() })),
    envelope('editor.projected', z.looseObject({ position: z.tuple([z.number(), z.number(), z.number()]).nullable() })),
    envelope('editor.placement', placementResult),
    envelope(
      'editor.screen',
      z.union([
        z.looseObject({ id: z.string(), x: z.number(), y: z.number() }),
        z.looseObject({ id: z.string(), offscreen: z.literal(true) }),
      ]),
    ),
    /**
     * The running scene's HD-2D document (`Hd2dSceneConfig`) and the biome and weather it is shown in; `doc: null`
     * when the scene has none. Sent when the game creates or drops its HD-2D and after each `hd2d.apply`.
     */
    envelope(
      'hd2d.scene',
      z.looseObject({
        doc: z.unknown(),
        biome: z.string().max(64).optional(),
        weather: z.string().max(64).optional(),
      }),
    ),
    /** Hides the host Pause control while false (the game shows its own menu); a reload or exit shows it again. */
    envelope('host.pause.visible', z.looseObject({ visible: z.boolean() })),
    /** Ask the host to open its pause menu. */
    envelope('host.pause', z.looseObject({})),
    /**
     * A run is starting: the host shows these `gameOptions` (manifest ids) on a sheet titled `title` and answers with
     * `run.options.closed`. Hosts that show it advertise the `host.runOptions` capability.
     */
    envelope(
      'host.runOptions',
      z.looseObject({
        title: z.string().min(1).max(80),
        options: z.array(z.string().min(1).max(64)).min(1).max(8),
      }),
    ),
    /** Which host touch controls the current screen shows; `gameplay` until the game says otherwise. */
    envelope(
      'host.controls',
      z.looseObject({
        layout: controlsLayoutSchema,
        /**
         * A count on each named on-screen button's action (not a stick's tap action); at 0 the button greys and the host
         * ignores its touch presses (#2395).
         */
        badges: z.record(z.string().min(1).max(32), z.number().int().min(0).max(999)).optional(),
      }),
    ),
    envelope('host.back', z.looseObject({ enabled: z.boolean(), label: z.string().min(1).max(80).optional() })),
    /** Back was pressed and nothing in the game handles it: the host reloads the game at its root screen. */
    envelope('host.root', z.looseObject({})),
    /** Host hotkeys while the iframe has focus. */
    envelope('input.rawKey', z.looseObject({ code: z.string().max(32), down: z.boolean() })),
    /** The host fills identity and slot. */
    envelope('save.write', save),
    envelope('save.restored', z.looseObject({ save: save.optional() })),
    envelope('save.captured', z.looseObject({ save })),
    envelope(
      'score.submit',
      z.looseObject({
        requestId: messageId,
        board: scoreboardKey,
        ...ScoreEntryInputSchema.shape,
      }),
    ),
    envelope(
      'score.query',
      z.looseObject({
        requestId: messageId,
        board: scoreboardKey,
        kind: z.enum(['best', 'top']),
        scope: ScoreScopeSchema.optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    ),
    envelope('report.captured', z.looseObject({ screenshot: save.shape.thumbnail })),
    envelope(
      'capture.frame',
      z.looseObject({
        image: z
          .string()
          .max(REPORT_CAPTURE_MAX_CHARS)
          .regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/u)
          .optional(),
        capturedAt: z.number().nonnegative().optional(),
        fallback: z.boolean().optional(),
      }),
    ),
    envelope(
      'event',
      z.looseObject({ kind: z.enum(['achievement', 'analytics', 'checkpoint']), payload: z.unknown() }),
    ),
    /** iOS audio fallback. */
    envelope(
      'audio.relay',
      z.union([
        z.looseObject({ cue: z.string(), vol: z.number().min(0), rate: z.number().positive() }),
        z.looseObject({ loop: z.string(), gain: z.number().min(0) }),
      ]),
    ),
    /** Peer: its own input. */
    envelope('net.input', z.looseObject({ f: inputFrameSchema })),
    /** Host: the authoritative snapshot. */
    envelope('net.snapshot', netSnapshot),
    envelope('net.event', z.union([netEventPayloadSchema, netEvent])),
    /* Netcode v2 (see above). */
    envelope('net.inputs', netInputsPayloadSchema),
    envelope('net.state', netStatePayloadSchema),
    envelope('net.checksum', netChecksumPayloadSchema),
    envelope('net.recovery.request', netRecoveryRequestPayloadSchema),
    envelope('net.recovery', netRecoveryPayloadSchema),
    envelope('net.ready', z.looseObject({ ready: z.boolean(), seat: z.number().int().min(0).optional() })),
    envelope(
      'net.room.create',
      z.looseObject({ requestId: messageId, maxPlayers: z.number().int().min(2).max(MAX_PLAYERS) }),
    ),
    envelope('net.room.join', z.looseObject({ requestId: messageId, invite: z.string().min(1).max(2048) })),
    envelope('net.room.leave', z.looseObject({ requestId: messageId })),
    envelope('net.start.request', empty),
    envelope('net.pause.ack', z.looseObject({ epoch: z.string().min(1), tick: z.number().int().nonnegative() })),
    envelope('net.pause.late', z.looseObject({ epoch: z.string().min(1), tick: z.number().int().nonnegative() })),
    envelope('net.pause.position', z.looseObject({ epoch: z.string().min(1), tick: z.number().int().nonnegative() })),
    envelope('net.signal', z.looseObject({ data: z.string().max(Math.ceil(4096 / 3) * 4) })),
    envelope(
      'test.result',
      z.looseObject({ ok: z.boolean(), value: z.unknown().optional(), error: z.string().optional() }),
    ),
    envelope('error', z.looseObject({ code: z.string().min(1).max(64), message: z.string() })),
    envelope('fault', GameFault),
  ])
  .meta({ id: 'GameToHost' });
export type GameToHost = z.infer<typeof gameToHostSchema>;

/** The game's opening `hello`; the host reads only its protocol before the game is `ready`. */
export const gameHelloSchema = envelope('hello', z.looseObject({ protocol: z.number().int().min(1) }));

/** Any bridge message, either direction; the JSON Schema keeps each direction under `$defs`. */
export const bridgeMessageSchema = z.union([hostToGameSchema, gameToHostSchema]);

export const bridgeSchemas = {
  'bridge.v1': bridgeMessageSchema,
} satisfies Record<'bridge.v1', z.ZodType>;
