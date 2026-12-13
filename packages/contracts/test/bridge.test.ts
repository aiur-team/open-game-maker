import { describe, expect, it } from 'vitest';
import { toJSONSchema, type z } from 'zod';

import {
  envelope,
  gameToHostSchema,
  hostToGameSchema,
  NET_DATA_MAX_CHARS,
  inputFrameSchema,
  patchSchema,
  phaseSchema,
  SDK_PROTOCOL,
} from '../src/bridge.js';
import { InputFrameSchema, PhaseSchema } from '../src/room.js';
import { type ScoreEntryInput, WebScoreSubmitSchema } from '../src/scores.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

const bridgeJson = emittedValidator('bridge.v1');

function issuePaths(schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value);
  expect(result.success).toBe(false);
  return result.error!.issues.map((issue) => issue.path.join('.'));
}

describe('bridge contract', () => {
  it('carries runtime visibility and values for declared editor panels', () => {
    const message = {
      v: 1,
      id: 'panels-1',
      t: 'editor.panels.set',
      payload: { panels: [{ id: 'tuning', visible: false, values: { 'hero.speed': 4 } }] },
    };
    expect(gameToHostSchema.safeParse(message).success).toBe(true);
    expect(bridgeJson(message)).toBe(true);
    expect(gameToHostSchema.safeParse({ ...message, payload: { panels: [{ id: '', visible: true }] } }).success).toBe(
      false,
    );
  });

  it('reports host input at the simulation tick where the game applies it', () => {
    const message = {
      v: 1,
      id: 'input-1',
      t: 'replay.input',
      payload: {
        tick: 12,
        frame: { playerIndex: 0, tick: 12, source: 'touch', actions: { jump: true } },
        applied: true,
      },
    };
    expect(gameToHostSchema.safeParse(message).success).toBe(true);
    expect(bridgeJson(message)).toBe(true);
    expect(gameToHostSchema.safeParse({ ...message, payload: { ...message.payload, tick: -1 } }).success).toBe(false);
  });

  it('carries normalized editor projection requests and world-space results', () => {
    const request = { v: 1, id: 'project-1', t: 'editor.project', payload: { x: 0.25, y: 0.75 } };
    const response = {
      v: 1,
      id: 'project-2',
      replyTo: 'project-1',
      t: 'editor.projected',
      payload: { position: [2, 0, -1] },
    };
    expect(hostToGameSchema.safeParse(request).success).toBe(true);
    expect(gameToHostSchema.safeParse(response).success).toBe(true);
    expect(bridgeJson(request)).toBe(true);
    expect(bridgeJson(response)).toBe(true);
    expect(hostToGameSchema.safeParse({ ...request, payload: { x: -1, y: 0 } }).success).toBe(false);
    expect(gameToHostSchema.safeParse({ ...response, payload: { position: [1, 2] } }).success).toBe(false);
  });
  it('pins the wire protocol to 1', () => {
    expect(SDK_PROTOCOL).toBe(1);
  });

  it.each([
    ['bridge.v1.json', hostToGameSchema],
    ['bridge-design-apply.v1.json', hostToGameSchema],
    ['bridge-net-snapshot.v1.json', hostToGameSchema],
    ['bridge-ready.v1.json', gameToHostSchema],
    ['bridge-net-snapshot.v1.json', gameToHostSchema],
  ] as const)('accepts %s in both Zod and the emitted JSON Schema', (file, schema) => {
    const doc = loadJson(`fixtures/${file}`);
    expect(schema.safeParse(doc).success).toBe(true);
    expect(bridgeJson(doc)).toBe(true);
  });

  it('carries the hello tier the host picked', () => {
    const hello = hostToGameSchema.parse(loadJson('fixtures/bridge.v1.json'));
    expect(hello.t === 'hello' && hello.payload.tier).toBe('mobile');
  });

  it('accepts score submissions from the game', () => {
    const submit = {
      v: 1,
      id: 'm1',
      t: 'score.submit',
      payload: { requestId: 'r1', board: 'high', value: 48_200, run: { durationMs: 312_000, difficulty: 'expert' } },
    };
    expect(gameToHostSchema.parse(submit)).toEqual(submit);
    expect(hostToGameSchema.safeParse(submit).success).toBe(false);
    expect(bridgeJson(submit)).toBe(true);
  });

  it('uses the same run metadata rules for bridge and web score submissions', () => {
    const entry = { board: 'high', value: 48_200, run: { durationMs: 312_000, bonus: true } };
    const submit = { v: 1, id: 'm1', t: 'score.submit', payload: { requestId: 'r1', ...entry } };
    const webSubmit = { id: 'web_01JF0000000000000000000000', buildId: 'build-1', ...entry };
    expect(issuePaths(WebScoreSubmitSchema, webSubmit)).toEqual(['run']);
    expect(issuePaths(gameToHostSchema, submit)).toEqual(['payload.run']);
    expect(bridgeJson(submit)).toBe(false);
  });

  it.each([undefined, 312_000])('forwards optional run metrics with duration %s', (durationMs) => {
    const entry: ScoreEntryInput = { value: 48_200, run: { durationMs, elapsedMs: durationMs } };
    const submit = structuredClone({
      v: 1,
      id: 'm1',
      t: 'score.submit',
      payload: { requestId: 'r1', board: 'high', ...entry },
    });
    expect(gameToHostSchema.parse(submit)).toStrictEqual(submit);

    const webSubmit = { id: 'web_01JF0000000000000000000000', buildId: 'build-1', board: 'high', ...entry };
    const wirePayload: unknown = JSON.parse(JSON.stringify(webSubmit));
    expect(WebScoreSubmitSchema.parse(wirePayload)).toEqual(wirePayload);
  });

  it('rejects run metadata that becomes a non-object when forwarded as JSON', () => {
    const submit = {
      v: 1,
      id: 'm1',
      t: 'score.submit',
      payload: { requestId: 'r1', board: 'high', value: 48_200, run: new Date(0) },
    };
    expect(issuePaths(gameToHostSchema, structuredClone(submit))).toEqual(['payload.run']);
  });

  it('accepts household score queries from the game', () => {
    const query = {
      v: 1,
      id: 'm2',
      t: 'score.query',
      payload: { requestId: 'r2', board: 'high', kind: 'top', scope: 'household', limit: 10 },
    };
    expect(gameToHostSchema.parse(query)).toEqual(query);
    expect(bridgeJson(query)).toBe(true);
    const publicQuery = { ...query, payload: { ...query.payload, scope: 'everyone' } };
    expect(issuePaths(gameToHostSchema, publicQuery)).toEqual(['payload.scope']);
    expect(bridgeJson(publicQuery)).toBe(false);
  });

  it('returns the submission result for the matching request from the host', () => {
    const result = {
      v: 1,
      id: 'm3',
      t: 'score.result',
      payload: {
        requestId: 'r1',
        ok: true,
        submit: { id: 'web_01JF0000000000000000000000', status: 'accepted', personalBest: true, rank: 1, flags: [] },
      },
    };
    expect(hostToGameSchema.parse(result)).toEqual(result);
    expect(gameToHostSchema.safeParse(result).success).toBe(false);
    expect(bridgeJson(result)).toBe(true);
  });

  it('rejects negative submissions at the score value', () => {
    const submit = { v: 1, id: 'm1', t: 'score.submit', payload: { requestId: 'r1', board: 'high', value: -1 } };
    expect(issuePaths(gameToHostSchema, submit)).toEqual(['payload.value']);
    expect(bridgeJson(submit)).toBe(false);
  });

  it('counts code points in text entry requests and results in both validators', () => {
    const atLimit = '𠮷'.repeat(256);
    const overLimit = `${atLimit}𠮷`;
    const request = {
      v: 1,
      id: 'text-1',
      t: 'host.textEntry.open',
      payload: { kind: 'name', maxLength: 256, charset: atLimit, initial: atLimit },
    };
    const result = {
      v: 1,
      id: 'result-1',
      replyTo: request.id,
      t: 'host.textEntry.result',
      payload: { value: atLimit },
    };

    expect(gameToHostSchema.safeParse(request).success).toBe(true);
    expect(hostToGameSchema.safeParse(result).success).toBe(true);
    expect(bridgeJson(request)).toBe(true);
    expect(bridgeJson(result)).toBe(true);

    const overLimitResult = { ...result, payload: { value: overLimit } };
    expect(hostToGameSchema.safeParse(overLimitResult).success).toBe(false);
    expect(bridgeJson(overLimitResult)).toBe(false);
    for (const field of ['charset', 'initial']) {
      const overLimitRequest = { ...request, payload: { ...request.payload, [field]: overLimit } };
      expect(gameToHostSchema.safeParse(overLimitRequest).success).toBe(false);
      expect(bridgeJson(overLimitRequest)).toBe(false);
    }
  });

  it('accepts load progress and completion messages from a game', () => {
    const progress = {
      v: 1,
      id: 'load-1',
      t: 'load.progress',
      payload: { phase: 'ready', loaded: 64, total: 128, cachedBytes: 32 },
    };
    const done = {
      v: 1,
      id: 'load-2',
      t: 'load.done',
      payload: {
        ms: 250,
        fetchedBytes: 96,
        cachedBytes: 32,
        fetchedFiles: 2,
        cachedFiles: 1,
        persisted: null,
        usage: 1_024,
        quota: 4_096,
      },
    };

    expect(gameToHostSchema.parse(progress)).toEqual(progress);
    expect(gameToHostSchema.parse(done)).toEqual(done);
    expect(bridgeJson(progress)).toBe(true);
    expect(bridgeJson(done)).toBe(true);
    expect(hostToGameSchema.safeParse(progress).success).toBe(false);
    expect(hostToGameSchema.safeParse(done).success).toBe(false);
  });

  it('rejects invalid load progress counters and persistence states', () => {
    const progress = {
      v: 1,
      id: 'load-1',
      t: 'load.progress',
      payload: { phase: 'ready', loaded: -1, total: 128, cachedBytes: 0 },
    };
    const done = {
      v: 1,
      id: 'load-2',
      t: 'load.done',
      payload: {
        ms: 1,
        fetchedBytes: 0,
        cachedBytes: 0,
        fetchedFiles: 0,
        cachedFiles: 0,
        persisted: 'yes',
      },
    };

    expect(issuePaths(gameToHostSchema, progress)).toEqual(['payload.loaded']);
    expect(issuePaths(gameToHostSchema, done)).toEqual(['payload.persisted']);
  });

  // T07 §4.3 replaced T04's mp.* spelling with net.*; mp.* must stay unknown in both directions.
  it.each([hostToGameSchema, gameToHostSchema])('rejects the retired mp.snapshot type at t', (schema) => {
    const doc = loadJson('fixtures/bridge-negative/unknown-t.v1.json');
    expect(issuePaths(schema, doc)).toEqual(['t']);
    expect(bridgeJson(doc)).toBe(false);
  });

  it('rejects an envelope whose v is not 1', () => {
    const doc = loadJson('fixtures/bridge-negative/wrong-v.v1.json');
    expect(issuePaths(hostToGameSchema, doc)).toEqual(['v']);
    expect(bridgeJson(doc)).toBe(false);
  });

  it('rejects a net.snapshot over the 64 KiB base64 cap at payload.data', () => {
    const doc = loadJson<{ payload: { data: string } }>('fixtures/bridge-negative/over-cap.v1.json');
    expect(doc.payload.data.length).toBeGreaterThan(NET_DATA_MAX_CHARS);
    expect(issuePaths(hostToGameSchema, doc)).toEqual(['payload.data']);
    expect(issuePaths(gameToHostSchema, doc)).toEqual(['payload.data']);
    expect(bridgeJson(doc)).toBe(false);
  });

  /* A published bundle's inlined manifest names its media by shared address (#1250); a rejected ready never boots. */
  it('accepts the ready manifest of an immutable legacy self-controls build', () => {
    const ready = loadJson<{ payload: { manifest: { inputs: Record<string, unknown> } } }>(
      'fixtures/bridge-ready.v1.json',
    );
    ready.payload.manifest.inputs.touch = 'self';
    expect(gameToHostSchema.safeParse(ready).success).toBe(true);
    expect(bridgeJson(ready)).toBe(true);
  });

  it('keeps ready compatible with legacy values for newly typed manifest fields', () => {
    const ready = loadJson<{ payload: { manifest: Record<string, unknown> } }>('fixtures/bridge-ready.v1.json');
    Object.assign(ready.payload.manifest, {
      maxPlayers: null,
      assetBudgets: { lazy: { music: false } },
      portable: { standard: 2, targets: ['web'] },
    });

    const message = gameToHostSchema.parse(ready);
    expect(message.t === 'ready' && message.payload.manifest).toMatchObject({
      maxPlayers: undefined,
      assetBudgets: undefined,
      portable: undefined,
    });
    expect(bridgeJson(ready)).toBe(true);

    const declarations = {
      maxPlayers: 2,
      assetBudgets: { lazy: { music: { desktop: 1024 } } },
      portable: { standard: 1, targets: ['web'], requires: [], render: { default: { api: 'canvas2d', fit: 'fixed' } } },
    };
    Object.assign(ready.payload.manifest, declarations);
    const supported = gameToHostSchema.parse(ready);
    expect(supported.t === 'ready' && supported.payload.manifest).toMatchObject(declarations);
  });

  it('accepts a ready whose logo and loading images point at shared blobs', () => {
    const ready = loadJson<{ payload: { manifest: Record<string, unknown> } }>('fixtures/bridge-ready.v1.json');
    const shared = (n: number) => `/a/${String(n).repeat(64)}.png`;
    ready.payload.manifest.logo = shared(1);
    ready.payload.manifest.loading = { portrait: shared(2), landscape: shared(3) };
    expect(gameToHostSchema.safeParse(ready).success).toBe(true);
    expect(bridgeJson(ready)).toBe(true);
    for (const logo of ['/a/not-a-hash.png', `/a/${'1'.repeat(64)}.js`, '/g/x/media/logo.png']) {
      ready.payload.manifest.logo = logo;
      expect(issuePaths(gameToHostSchema, ready)).toEqual(['payload.manifest.logo']);
      expect(bridgeJson(ready)).toBe(false);
    }
  });

  it('accepts compressed shared loading art in ready messages', () => {
    const ready = loadJson<{ payload: { manifest: Record<string, unknown> } }>('fixtures/bridge-ready.v1.json');
    ready.payload.manifest.loading = { portrait: `/a/${'1'.repeat(64)}.webp`, landscape: `/a/${'2'.repeat(64)}.avif` };
    expect(gameToHostSchema.safeParse(ready).success).toBe(true);
    expect(bridgeJson(ready)).toBe(true);
  });

  it('keeps direction: a game cannot send design.apply and a host cannot send ready', () => {
    expect(gameToHostSchema.safeParse(loadJson('fixtures/bridge-design-apply.v1.json')).success).toBe(false);
    expect(hostToGameSchema.safeParse(loadJson('fixtures/bridge-ready.v1.json')).success).toBe(false);
  });

  it('rejects patch ops outside the T08 subset', () => {
    const doc = loadJson<{ payload: { patches: { op: string }[] } }>('fixtures/bridge-design-apply.v1.json');
    doc.payload.patches[0]!.op = 'move';
    expect(issuePaths(hostToGameSchema, doc)).toEqual(['payload.patches.0.op']);
    expect(patchSchema.safeParse({ op: 'add', path: ['a', 1], value: 2 }).success).toBe(true);
  });

  it('is strict on the envelope and loose on payloads', () => {
    const hello = loadJson<Record<string, unknown> & { payload: Record<string, unknown> }>('fixtures/bridge.v1.json');
    expect(hostToGameSchema.safeParse({ ...hello, extra: 1 }).success).toBe(false);
    const future = { ...hello, payload: { ...hello.payload, futureField: true } };
    expect(hostToGameSchema.parse(future).payload).toHaveProperty('futureField', true);
    expect(bridgeJson(future)).toBe(true);
  });

  it('caps message ids at 64 characters', () => {
    const hello = loadJson<Record<string, unknown>>('fixtures/bridge.v1.json');
    expect(issuePaths(hostToGameSchema, { ...hello, id: 'x'.repeat(65) })).toEqual(['id']);
    expect(issuePaths(hostToGameSchema, { ...hello, id: '' })).toEqual(['id']);
    expect(issuePaths(hostToGameSchema, { ...hello, replyTo: 'x'.repeat(65) })).toEqual(['replyTo']);
  });

  it('forbids text in a relayed input frame', () => {
    const frame = { seq: 1, tick: 2, axes: [0.5], buttons: 3 };
    const message = { v: 1, id: 'n1', t: 'net.input', payload: { f: frame } };
    expect(gameToHostSchema.safeParse(message).success).toBe(true);
    // strict frame: the unrecognised `text` key is reported on the frame itself
    expect(issuePaths(gameToHostSchema, { ...message, payload: { f: { ...frame, text: 'hi' } } })).toEqual([
      'payload.f',
    ]);
    // host → game frames carry the server-stamped playerIndex
    expect(issuePaths(hostToGameSchema, message)).toEqual(['payload.f.playerIndex']);
  });

  // Watchers switch Follow/Free through this host-only command; a game must never send it back.
  it('round-trips editor.camera host → game in Zod and the emitted JSON Schema', () => {
    for (const payload of [{ mode: 'follow' }, { mode: 'follow', target: 'player_0' }, { mode: 'free' }]) {
      const message = { v: 1, id: 'c1', t: 'editor.camera', payload };
      expect(hostToGameSchema.parse(JSON.parse(JSON.stringify(message)))).toEqual(message);
      expect(bridgeJson(message)).toBe(true);
      expect(gameToHostSchema.safeParse(message).success).toBe(false);
    }
    const bad = { v: 1, id: 'c2', t: 'editor.camera', payload: { mode: 'orbit' } };
    expect(issuePaths(hostToGameSchema, bad)).toEqual(['payload.mode']);
    expect(bridgeJson(bad)).toBe(false);
    expect(issuePaths(hostToGameSchema, { ...bad, payload: { mode: 'follow', target: '' } })).toEqual([
      'payload.target',
    ]);
  });

  // The editor's HD-2D tool only works one way round: it sends a document, the game reports the one it renders.
  it('carries hd2d.apply host → game and hd2d.scene game → host', () => {
    const doc = { version: 1, lighting: { ambient: { color: '#ffffff', intensity: 1 } } };
    const apply = { v: 1, id: 'h1', t: 'hd2d.apply', payload: { doc, weather: 'rain' } };
    expect(hostToGameSchema.parse(JSON.parse(JSON.stringify(apply)))).toEqual(apply);
    expect(bridgeJson(apply)).toBe(true);
    expect(gameToHostSchema.safeParse(apply).success).toBe(false);
    expect(issuePaths(hostToGameSchema, { ...apply, payload: { doc, weather: '' } })).toEqual(['payload.weather']);

    for (const payload of [{ doc, biome: 'forest', weather: 'clear' }, { doc: null }]) {
      const scene = { v: 1, id: 'h2', t: 'hd2d.scene', payload };
      expect(gameToHostSchema.parse(JSON.parse(JSON.stringify(scene)))).toEqual(scene);
      expect(bridgeJson(scene)).toBe(true);
      expect(hostToGameSchema.safeParse(scene).success).toBe(false);
    }
  });

  it('builds envelopes with a literal type', () => {
    const ping = envelope('custom.ping', patchSchema.pick({ op: true }));
    expect(ping.safeParse({ v: 1, id: 'p', t: 'custom.ping', payload: { op: 'add' } }).success).toBe(true);
    expect(ping.safeParse({ v: 1, id: 'p', t: 'custom.pong', payload: { op: 'add' } }).success).toBe(false);
  });
});

describe('copies of OGM-050 shapes', () => {
  /* the bridge copies InputFrame and Phase instead of importing room code; a drifted copy lets a frame the room rejects through the iframe */
  it.each([
    ['InputFrame', inputFrameSchema, InputFrameSchema],
    ['Phase', phaseSchema, PhaseSchema],
  ] as const)('%s matches room.ts', (_name, copy, owner) => {
    expect(toJSONSchema(copy)).toEqual(toJSONSchema(owner));
  });
});
