import { readdirSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { SDK_PROTOCOL, gameHelloSchema, gameToHostSchema } from '../src/bridge.js';
import { builtGameManifestSchema, controlDeclSchema, editorProblems, gameDescriptionSchema } from '../src/game.js';
import { loadJson } from './helpers.js';

/*
 * The host must keep accepting what live and pinned game builds already send (#2075). Each fixture is a build's own
 * output; only that game's pin move updates it. When one fails, keep the old form accepted instead of editing it.
 */
const packageRoot = new URL('../', import.meta.url);
const list = (dir: string) => readdirSync(new URL(dir, packageRoot)).sort();

const manifests = list('fixtures/live-builds/manifests/').map((file) => ({
  file,
  doc: loadJson(`fixtures/live-builds/manifests/${file}`),
}));
const protocols = list('fixtures/live-builds/bridge/').map((dir) => ({
  dir,
  protocol: Number(/^protocol-(\d+)$/u.exec(dir)?.[1]),
  hello: loadJson(`fixtures/live-builds/bridge/${dir}/hello.json`),
  ready: loadJson(`fixtures/live-builds/bridge/${dir}/ready.json`),
}));

function issues(result: { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } }) {
  return result.success ? [] : result.error!.issues.map((issue) => `/${issue.path.join('/')}: ${issue.message}`);
}

describe('live game builds', () => {
  it('has a manifest for each live game', () => {
    expect(manifests.map(({ file }) => file)).toEqual([
      'blobs.json',
      'dusk-helm.json',
      'goblin-cellar.json',
      'house-of-loki.json',
      'restorebound.json',
    ]);
  });

  /* The publish check in services/api/src/builds/publish.ts. */
  it.each(manifests)('publish accepts $file', ({ doc }) => {
    const parsed = builtGameManifestSchema.safeParse(doc);
    expect(issues(parsed)).toEqual([]);
    const description = parsed.data?.description;
    if (description !== undefined) expect(issues(gameDescriptionSchema.safeParse(description))).toEqual([]);
  });

  /*
   * A part of the editor the host can't read is dropped without a word, and the game falls back to the old editor. A
   * control the API can't read makes it refuse every edit of that build.
   */
  it.each(manifests)('the editor of $file is read whole', ({ doc }) => {
    const { editorCategories, controls = [] } = doc as { editorCategories?: unknown; controls?: unknown[] };
    expect(builtGameManifestSchema.parse(doc).editorCategories).toEqual(editorCategories);
    expect(issues(controlDeclSchema.array().safeParse(controls))).toEqual([]);
    expect(editorProblems(doc, controls).filter(({ level }) => level === 'error')).toEqual([]);
  });

  it('has the editors people use today', () => {
    const editors = manifests.filter(({ doc }) => 'editorCategories' in (doc as object)).map(({ file }) => file);
    expect(editors).toEqual(['blobs.json', 'dusk-helm.json', 'goblin-cellar.json', 'house-of-loki.json']);
  });

  /* `credits` can name real people, and this repository is public (#3833). */
  it.each(manifests)('leaves the people in the credits out of $file', ({ doc }) => {
    expect(Object.keys(doc as object)).not.toContain('credits');
  });

  /* A published build inlines its manifest in `ready`; the host bridge uses the built manifest schema as its base. */
  it.each(manifests)('the bridge accepts the ready of $file', ({ doc }) => {
    const ready = { v: 1, id: 'g-2', t: 'ready', payload: { protocol: SDK_PROTOCOL, manifest: doc, marks: [] } };
    expect(issues(gameToHostSchema.safeParse(ready))).toEqual([]);
  });
});

describe('pinned bridge protocols', () => {
  it('has a handshake for the current protocol', () => {
    expect(protocols.map(({ protocol }) => protocol)).toContain(SDK_PROTOCOL);
  });

  /*
   * packages/host/src/bridge.ts reads hello with gameHelloSchema, then ready with gameToHostSchema, and fails any
   * other protocol than SDK_PROTOCOL. So a protocol bump with an older pinned handshake still here fails on purpose:
   * the host must keep accepting that protocol before the bump lands.
   */
  it.each(protocols)('the host completes the $dir handshake', ({ protocol, hello, ready }) => {
    expect(protocol).toBe(SDK_PROTOCOL);
    expect(issues(gameHelloSchema.safeParse(hello))).toEqual([]);
    const parsed = gameToHostSchema.safeParse(ready);
    expect(issues(parsed)).toEqual([]);
    expect(parsed.data?.t === 'ready' && parsed.data.payload.protocol).toBe(SDK_PROTOCOL);
  });
});
