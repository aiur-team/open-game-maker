// The mini object parser does not probe JS code generation under the draft CSP.
import { z } from 'zod/mini';
import type { ImportedSaveCompatibility } from '@ogm/contracts';
import { isPortableRelativeFile } from '../external/storage/memfs.js';
import { prebuiltKeys } from './prebuilt-keys.js';

const sha256 = z.string().check(z.regex(/^[a-f0-9]{64}$/u));
const runtimePath = z.string().check(z.maxLength(256), z.refine(isLocalPath, 'Expected a relative POSIX path'));
const boundedInt = (min: number, max: number) => z.int().check(z.minimum(min), z.maximum(max));
const axis = boundedInt(0, 3);
export const emscriptenPauseAction = 'hostPause';
export const PREBUILT_MAX_PAYLOAD_BYTES = 64 * 1024 * 1024;

const common = {
  version: z.literal(1),
  sourceRevision: z.string().check(z.regex(/^[a-f0-9]{40}$/u)),
  artifactSha256: sha256,
  mount: runtimePath,
  stage: z.strictObject({ sourceDir: runtimePath, publicDir: runtimePath }),
  canvasId: z.string().check(z.regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/u)),
  viewport: z.strictObject({ width: boundedInt(1, 8192), height: boundedInt(1, 8192) }),
  audio: z.enum(['sdl3', 'openal']),
  args: z.optional(
    z
      .array(
        z.string().check(
          z.maxLength(512),
          z.refine((arg) => !arg.includes('\0'), 'Invalid argument'),
        ),
      )
      .check(z.maxLength(32)),
  ),
  save: z.optional(
    z.strictObject({
      saveSchemaVersion: z.int().check(z.minimum(0)),
      // The shared external storage backend validates compatibility before engine startup.
      compatibility: z.custom<ImportedSaveCompatibility>(
        (value) => value !== null && typeof value === 'object' && !Array.isArray(value),
      ),
      memfs: z.strictObject({
        root: z.string().check(z.refine(isAbsolutePath, 'Expected an absolute MEMFS path')),
        files: z.array(runtimePath).check(z.minLength(1)),
      }),
    }),
  ),
};

const binding = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('key'),
    scancode: boundedInt(1, 511).check(z.refine((value) => value !== 41, 'Escape is reserved by the host')),
    keycode: boundedInt(1, 0x7fffffff).check(z.refine((value) => value !== 27, 'Escape is reserved by the host')),
  }),
  z.strictObject({
    kind: z.literal('pad-button'),
    button: boundedInt(0, 25).check(z.refine((value) => value !== 6, 'Start is reserved by the host')),
  }),
  z.strictObject({ kind: z.literal('pad-axis'), axis }),
  z.strictObject({ kind: z.literal('pad-stick'), xAxis: axis, yAxis: axis }),
]);

const emscriptenNativeConfigV1Schema = z
  .strictObject({
    ...common,
    runtime: z.optional(z.strictObject({ kind: z.literal('native-bridge') })),
    files: z.strictObject({
      factory: runtimePath.check(z.refine((path) => path.endsWith('.mjs'), 'Expected an ES module factory (.mjs)')),
      wasm: runtimePath.check(z.refine((path) => path.endsWith('.wasm'), 'Expected a WebAssembly binary (.wasm)')),
      data: z.optional(
        runtimePath.check(z.refine((path) => path.endsWith('.data'), 'Expected a preload sidecar (.data)')),
      ),
    }),
    input: z.record(z.string().check(z.regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/u)), binding),
  })
  .check(
    z.superRefine(({ input, files, stage, mount }, ctx) => {
      const stem = files.factory.slice(0, -4);
      if (files.wasm !== `${stem}.wasm` || (files.data && files.data !== `${stem}.data`)) {
        ctx.addIssue({
          code: 'custom',
          path: ['files'],
          message: 'Factory and sidecars must share a directory and stem',
        });
      }
      if (stageOverlapsSource(stage, mount)) {
        ctx.addIssue({
          code: 'custom',
          path: ['stage'],
          message: 'Stage source and output directories must be separate',
        });
      }

      const used = new Set<string>();
      const actions = Object.entries(input);
      if (actions.length > 31)
        ctx.addIssue({ code: 'custom', path: ['input'], message: 'At most 31 game actions alongside host pause' });
      for (const [action, mapping] of actions) {
        if (action === emscriptenPauseAction) {
          ctx.addIssue({ code: 'custom', path: ['input', action], message: 'The host pause action is reserved' });
        }
        const controls =
          mapping.kind === 'key'
            ? [`key:${mapping.scancode}`]
            : mapping.kind === 'pad-button'
              ? [`button:${mapping.button}`]
              : mapping.kind === 'pad-axis'
                ? [`axis:${mapping.axis}`]
                : [`axis:${mapping.xAxis}`, `axis:${mapping.yAxis}`];
        for (const control of controls) {
          if (used.has(control)) {
            ctx.addIssue({ code: 'custom', path: ['input', action], message: `Control already mapped: ${control}` });
          }
          used.add(control);
        }
      }
    }),
  );

// The physical Escape opens the host menu, so a host button may still press the engine's Escape.
const engineKey = {
  code: z.string().check(z.regex(/^[a-zA-Z][a-zA-Z0-9]{0,31}$/u)),
  key: z.string().check(z.minLength(1), z.maxLength(32)),
  keyCode: boundedInt(1, 255),
};
const stickKey = z.strictObject(engineKey);

const emscriptenPrebuiltConfigV1Schema = z
  .strictObject({
    ...common,
    input: z.record(
      z.string().check(z.regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/u)),
      z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('key'), ...engineKey }),
        z.strictObject({ kind: z.literal('stick'), up: stickKey, down: stickKey, left: stickKey, right: stickKey }),
      ]),
    ),
    runtime: z.strictObject({
      kind: z.literal('prebuilt'),
      glue: runtimePath.check(z.refine((path) => path.endsWith('.js'), 'Expected classic script glue (.js)')),
      wasm: runtimePath.check(z.refine((path) => path.endsWith('.wasm'), 'Expected a WebAssembly binary (.wasm)')),
      factoryGlobal: z.string().check(z.regex(/^[a-zA-Z_$][a-zA-Z0-9_$]{0,63}$/u)),
      patches: z
        .array(
          z.strictObject({
            anchor: z.string().check(z.minLength(1), z.maxLength(32768)),
            replacement: z.string().check(z.maxLength(32768)),
            what: z.string().check(z.minLength(1), z.maxLength(128)),
          }),
        )
        .check(z.maxLength(64)),
      pause: z.enum(['pauseMainLoop', 'browserMainLoop']),
      saveRoot: z.string().check(z.refine(isPortableAbsolutePath, 'Expected a portable absolute MEMFS path')),
      payloads: z
        .array(
          z.strictObject({
            path: z.string().check(z.refine(isPortableAbsolutePath, 'Expected a portable absolute MEMFS path')),
            file: runtimePath,
          }),
        )
        .check(z.maxLength(64)),
    }),
  })
  .check(
    z.superRefine(({ input, runtime, save, stage, mount }, ctx) => {
      const files = [runtime.glue, runtime.wasm, ...runtime.payloads.map(({ file }) => file)];
      const names = files.map((file) => file.split('/').at(-1));
      if (new Set(names).size !== names.length) {
        ctx.addIssue({ code: 'custom', path: ['runtime'], message: 'Duplicate prebuilt file names' });
      }
      const targets = runtime.payloads.map(({ path }) => path);
      if (
        new Set(targets).size !== targets.length ||
        targets.some((path) => targets.some((other) => other.startsWith(`${path}/`))) ||
        targets.some(
          (path) =>
            path === runtime.saveRoot ||
            path.startsWith(`${runtime.saveRoot}/`) ||
            runtime.saveRoot.startsWith(`${path}/`),
        )
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['runtime', 'payloads'],
          message: 'Duplicate or overlapping payload path',
        });
      }
      if (save && save.memfs.root !== runtime.saveRoot) {
        ctx.addIssue({ code: 'custom', path: ['save', 'memfs', 'root'], message: 'Save root must match the runtime' });
      }
      if (save && !save.memfs.files.every(isPortableRelativeFile)) {
        ctx.addIssue({ code: 'custom', path: ['save', 'memfs', 'files'], message: 'Expected portable save paths' });
      }
      if (stageOverlapsSource(stage, mount)) {
        ctx.addIssue({
          code: 'custom',
          path: ['stage'],
          message: 'Stage source and output directories must be separate',
        });
      }
      if (Object.keys(input).length > 31 || Object.hasOwn(input, emscriptenPauseAction)) {
        ctx.addIssue({
          code: 'custom',
          path: ['input'],
          message: 'Host pause is reserved and at most 31 game actions are allowed',
        });
      }
      const keys = prebuiltKeys(input);
      if (
        new Set(keys.map(({ code }) => code)).size !== keys.length ||
        new Set(keys.map(({ keyCode }) => keyCode)).size !== keys.length
      ) {
        ctx.addIssue({ code: 'custom', path: ['input'], message: 'Duplicate key binding' });
      }
    }),
  );

export const emscriptenConfigV1Schema = emscriptenNativeConfigV1Schema;
export const emscriptenRuntimeConfigV1Schema = z.union([
  emscriptenNativeConfigV1Schema,
  emscriptenPrebuiltConfigV1Schema,
]);
export type EmscriptenConfigV1 = z.input<typeof emscriptenConfigV1Schema>;
export type EmscriptenRuntimeConfigV1 = z.input<typeof emscriptenRuntimeConfigV1Schema>;
export type EmscriptenNativeConfigV1 = EmscriptenConfigV1;
export type EmscriptenPrebuiltConfigV1 = z.input<typeof emscriptenPrebuiltConfigV1Schema>;
export type EmscriptenBindingV1 = EmscriptenNativeConfigV1['input'][string];

export function isLocalPath(path: string): boolean {
  return path.split('/').every((part) => /^[a-zA-Z0-9_.-]+$/u.test(part) && part !== '.' && part !== '..');
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') && isLocalPath(path.slice(1));
}

function isPortableAbsolutePath(path: string): boolean {
  return path.startsWith('/') && isPortableRelativeFile(path.slice(1));
}

export function stageOverlapsSource(stage: { sourceDir: string; publicDir: string }, mount: string): boolean {
  const output = `${stage.publicDir}/${mount}`;
  return (
    stage.sourceDir === output || stage.sourceDir.startsWith(`${output}/`) || output.startsWith(`${stage.sourceDir}/`)
  );
}

export function emscriptenFiles(config: EmscriptenRuntimeConfigV1): string[] {
  if ('runtime' in config && config.runtime?.kind === 'prebuilt') {
    return [config.runtime.glue, config.runtime.wasm, ...config.runtime.payloads.map(({ file }) => file)];
  }
  if (!('files' in config)) throw new Error('Missing native Emscripten files');
  const { factory, wasm, data } = config.files;
  return data === undefined ? [factory, wasm] : [factory, wasm, data];
}
