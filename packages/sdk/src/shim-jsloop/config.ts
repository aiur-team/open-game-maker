import type { GameManifest } from '@ogm/contracts';
import { ImportedSaveCompatibilitySchema } from '@ogm/contracts/browser';
import { z } from 'zod/mini';

import type { ExternalStorageConfig } from '../external/storage.js';
import { withShimManifestDefaults } from '../shim-core/manifest.js';
import { normalizeKeyCode } from '../shim-core/web/keys.js';

const name = z.string().check(z.regex(/^[a-z][a-z0-9_.-]{0,31}$/u));
export const jsLoopPathSchema = z.string().check(
  z.maxLength(240),
  z.regex(/^[A-Za-z0-9_@.-]+(?:\/[A-Za-z0-9_@.-]+)*$/u),
  z.refine(
    (path) => path.split('/').every((part) => part !== '.' && part !== '..'),
    'path must stay within the artifact',
  ),
);

const keyboardCode = z
  .string()
  .check(z.regex(/^(Arrow(Up|Down|Left|Right)|Numpad[2468]|Space|Enter|Key[A-Z]|Digit[0-9])$/u));
const keyBinding = z.strictObject({
  action: name,
  code: keyboardCode,
  key: z.string().check(z.minLength(1), z.maxLength(16)),
});

function keyFor(code: string): string {
  code = normalizeKeyCode(code);
  if (code === 'Space') return ' ';
  if (code.startsWith('Key')) return code.slice(3).toLowerCase();
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

const bindingList = z.array(keyBinding).check(
  z.maxLength(32),
  z.refine(
    (bindings) =>
      new Set(bindings.map(({ action }) => action)).size === bindings.length &&
      new Set(bindings.map(({ code }) => normalizeKeyCode(code))).size === bindings.length &&
      bindings.every(({ action, code, key }) => key === keyFor(code) && !['pause', 'menu', 'start'].includes(action)),
    'keyboard bindings must be unique, match their physical code, and avoid OGM menu actions',
  ),
);

const unique = (values: string[]) => new Set(values).size === values.length;
const dimension = z.int().check(z.minimum(1), z.maximum(8192));
export const jsLoopConfigSchema = z.strictObject({
  version: z.literal(1),
  sourceRevision: z.string().check(z.regex(/^[0-9a-f]{40}$/u)),
  entry: jsLoopPathSchema,
  viewport: z.strictObject({
    width: dimension,
    height: dimension,
    canvases: z
      .array(z.string().check(z.regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u)))
      .check(z.minLength(1), z.maxLength(4), z.refine(unique)),
  }),
  bindings: bindingList,
  storage: z.optional(
    z.strictObject({
      keys: z
        .array(z.string().check(z.minLength(1), z.maxLength(160)))
        .check(z.minLength(1), z.maxLength(256), z.refine(unique)),
      saveSchemaVersion: z.int().check(z.minimum(1)),
      compatibility: ImportedSaveCompatibilitySchema,
    }),
  ),
});

export type JsLoopConfigV1 = z.input<typeof jsLoopConfigSchema>;
export type JsLoopKeyBinding = z.infer<typeof keyBinding>;

export function jsLoopStorageConfig(config: JsLoopConfigV1): ExternalStorageConfig | undefined {
  const storage = config.storage;
  return (
    storage && {
      localStorage: storage.keys,
      saveSchemaVersion: storage.saveSchemaVersion,
      compatibility: storage.compatibility,
    }
  );
}

export function configureJsLoopManifest(manifest: GameManifest, config: JsLoopConfigV1): GameManifest {
  const { bindings, storage } = jsLoopConfigSchema.parse(config);
  const configured: GameManifest = {
    ...manifest,
    saves: Boolean(storage),
    manualSaveSlots: false,
  };
  if (storage) {
    configured.importedSave = storage.compatibility;
    configured.saveSchema = storage.saveSchemaVersion;
  } else {
    delete configured.importedSave;
    delete configured.saveSchema;
  }
  return withShimManifestDefaults(configured, {
    actions: { ...Object.fromEntries(bindings.map(({ action }) => [action, 'button'] as const)), pause: 'button' },
    controlBindings: Object.fromEntries(bindings.map(({ action, code }) => [code, action])),
  });
}
