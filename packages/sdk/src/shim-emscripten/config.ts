// The mini object parser does not probe JS code generation under the draft CSP.
import { z } from 'zod/mini';
import type { ImportedSaveCompatibility } from '@ogm/contracts';

const sha256 = z.string().check(z.regex(/^[a-f0-9]{64}$/u));
const runtimePath = z.string().check(z.maxLength(256), z.refine(isLocalPath, 'Expected a relative POSIX path'));
const boundedInt = (min: number, max: number) => z.int().check(z.minimum(min), z.maximum(max));
const axis = boundedInt(0, 3);
export const emscriptenPauseAction = 'hostPause';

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

export const emscriptenConfigV1Schema = z
  .strictObject({
    version: z.literal(1),
    sourceRevision: z.string().check(z.regex(/^[a-f0-9]{40}$/u)),
    artifactSha256: sha256,
    files: z.strictObject({
      factory: runtimePath.check(z.refine((path) => path.endsWith('.mjs'), 'Expected an ES module factory (.mjs)')),
      wasm: runtimePath.check(z.refine((path) => path.endsWith('.wasm'), 'Expected a WebAssembly binary (.wasm)')),
      data: z.optional(
        runtimePath.check(z.refine((path) => path.endsWith('.data'), 'Expected a preload sidecar (.data)')),
      ),
    }),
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
    input: z.record(z.string().check(z.regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/u)), binding),
    save: z.optional(
      z.strictObject({
        saveSchemaVersion: z.int().check(z.minimum(0)),
        // The shared external storage backend validates the compatibility metadata before engine startup.
        compatibility: z.custom<ImportedSaveCompatibility>(
          (value) => value !== null && typeof value === 'object' && !Array.isArray(value),
        ),
        memfs: z.strictObject({
          root: z
            .string()
            .check(
              z.refine((path) => path.startsWith('/') && isLocalPath(path.slice(1)), 'Expected an absolute MEMFS path'),
            ),
          files: z.array(runtimePath).check(z.minLength(1)),
        }),
      }),
    ),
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
      const { sourceDir, publicDir } = stage;
      const outputDir = `${publicDir}/${mount}`;
      if (sourceDir === outputDir || sourceDir.startsWith(`${outputDir}/`) || outputDir.startsWith(`${sourceDir}/`)) {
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

export type EmscriptenConfigV1 = z.input<typeof emscriptenConfigV1Schema>;
export type EmscriptenBindingV1 = EmscriptenConfigV1['input'][string];

function isLocalPath(path: string): boolean {
  return path.split('/').every((part) => /^[a-zA-Z0-9_.-]+$/u.test(part) && part !== '.' && part !== '..');
}

export function emscriptenFiles(config: EmscriptenConfigV1): string[] {
  const { factory, wasm, data } = config.files;
  return data === undefined ? [factory, wasm] : [factory, wasm, data];
}
