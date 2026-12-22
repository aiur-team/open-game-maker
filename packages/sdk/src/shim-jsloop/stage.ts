import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameManifestSchema } from '@ogm/contracts';
import { build, type Loader, type Plugin } from 'esbuild';
import { parse, serialize, type DefaultTreeAdapterMap } from 'parse5';
import { z } from 'zod';
import { z as mini } from 'zod/mini';

import type { ShimStageFileV1, ShimStageV1 } from '../shim-core/stage.js';
import { configureJsLoopManifest, jsLoopConfigSchema, jsLoopPathSchema } from './config.js';
import { jsLoopRewrites, transformJsLoopModules } from './transform.js';

const GAME = 'jsloop.game.js';
const BOOT = 'jsloop.boot.js';
const RECEIPT = 'jsloop.stage.json';
const HTML = 'index.html';
const MANIFEST = 'manifest.json';
const GENERATED = new Set([GAME, BOOT, RECEIPT, HTML, MANIFEST]);
const NAMESPACE = 'ogm-jsloop-game';
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_CONTENT_BYTES = 256 * 1024 * 1024;
const moduleLoaders: Readonly<Record<string, Loader>> = {
  '.js': 'js',
  '.mjs': 'js',
  '.ts': 'ts',
  '.mts': 'ts',
  '.json': 'json',
};

const stageSchema = z.strictObject({
  sourceDir: z.string().min(1),
  outputDir: z.string().min(1),
  game: jsLoopPathSchema,
  runtime: mini.extend(jsLoopConfigSchema, { entry: mini.literal(GAME) }),
  manifest: gameManifestSchema,
  build: z.enum(['draft', 'test', 'published']).default('draft'),
  assets: z.array(jsLoopPathSchema).default([]),
  notices: z.array(jsLoopPathSchema).min(1),
  imports: z.record(z.string().regex(/^(?:@[\w.-]+\/)?[\w.-]+(?:\/[\w.-]+)*$/u), jsLoopPathSchema).default({}),
  omitLinks: z.array(z.string().min(1)).default([]),
  workers: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/u), jsLoopPathSchema).default({}),
  transforms: z
    .array(
      z.strictObject({
        path: jsLoopPathSchema,
        expect: z.partialRecord(z.enum(jsLoopRewrites), z.int().min(0).max(1000)),
        audioReceivers: z.array(z.string().min(1).max(160)).optional(),
        audioConstructors: z.array(z.string().min(1).max(160)).max(8).optional(),
        draw: z.union([z.string().min(1).max(160), z.array(z.string().min(1).max(160)).min(1).max(8)]).optional(),
        wallClockMethods: z
          .array(z.string().regex(/^[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*$/u))
          .max(16)
          .optional(),
        disabledMethods: z
          .array(z.string().regex(/^[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*$/u))
          .max(16)
          .optional(),
        workers: z.record(z.string().min(1).max(240), z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/u)).optional(),
        nativePause: z
          .union([z.string().min(1).max(300), z.array(z.string().min(1).max(300)).min(1).max(8)])
          .optional(),
      }),
    )
    .min(1)
    .max(128),
});
export type JsLoopStageConfigV1 = z.input<typeof stageSchema>;

type Stage = z.output<typeof stageSchema>;
type TreeNode = DefaultTreeAdapterMap['node'];

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

async function readPins(source: string, pins: readonly ShimStageFileV1[]): Promise<Map<string, Buffer>> {
  const inputs = new Map<string, Buffer>();
  let bytes = 0;
  for (const { path, sha256: expected } of pins) {
    if (!jsLoopPathSchema.safeParse(path).success || !/^[0-9a-f]{64}$/u.test(expected) || inputs.has(path)) {
      throw new Error(`JS-loop invalid or duplicate input pin: ${path}`);
    }
    const absolute = join(source, path);
    const info = await lstat(absolute);
    if (!info.isFile() || (await realpath(absolute)) !== absolute || info.size > MAX_FILE_BYTES) {
      throw new Error(`JS-loop input must be a regular, contained file within the stage budget: ${path}`);
    }
    const content = await readFile(absolute);
    bytes += content.length;
    if (content.length > MAX_FILE_BYTES || bytes > MAX_CONTENT_BYTES)
      throw new Error(`JS-loop input byte budget exceeded: ${path}`);
    if (sha256(content) !== expected) throw new Error(`JS-loop input digest mismatch: ${path}`);
    inputs.set(path, content);
  }
  return inputs;
}

function requirePin(inputs: ReadonlyMap<string, Buffer>, path: string): Buffer {
  const content = inputs.get(path);
  if (!content) throw new Error(`JS-loop input is missing a source pin: ${path}`);
  return content;
}

function localReference(value: string): string | undefined {
  const path = value.startsWith('./')
    ? value.slice(2)
    : value.startsWith('/') && !value.startsWith('//')
      ? value.slice(1)
      : value;
  return jsLoopPathSchema.safeParse(path).success ? path : undefined;
}

function stageDocument(source: string, config: Stage, assets: ReadonlySet<string>): string {
  const document = parse(source);
  const removed = new Set<string>();
  const canvases = new Set<string>();
  let scripts = 0;
  function walk(node: TreeNode): void {
    if ('attrs' in node) {
      const attr = (name: string) => node.attrs.find((item) => item.name === name)?.value;
      if (
        ['base', 'embed', 'iframe', 'object', 'style', 'template'].includes(node.tagName) ||
        (node.tagName === 'meta' && attr('http-equiv')?.toLowerCase() === 'refresh')
      ) {
        throw new Error(`JS-loop document has unsupported element: ${node.tagName}`);
      }
      if (node.tagName === 'script') {
        if (
          attr('type') !== 'module' ||
          localReference(attr('src') ?? '') !== config.game ||
          node.childNodes.some((child) => child.nodeName === '#text' && 'value' in child && child.value.trim())
        ) {
          throw new Error('JS-loop document must load only its declared external module');
        }
        node.attrs = [
          { name: 'type', value: 'module' },
          { name: 'src', value: `./${BOOT}` },
        ];
        scripts += 1;
        return;
      }
      const id = attr('id');
      if (id && config.runtime.viewport.canvases.includes(id)) {
        if (node.tagName !== 'canvas' || canvases.has(id))
          throw new Error(`JS-loop canvas ID is invalid or duplicated: ${id}`);
        canvases.add(id);
      }
      if ((node.tagName === 'link' || node.tagName === 'a') && config.omitLinks.includes(attr('href') ?? '')) {
        const href = attr('href')!;
        if (removed.has(href)) throw new Error(`JS-loop removable link is duplicated: ${href}`);
        removed.add(href);
        if (node.tagName === 'link') {
          const parent = node.parentNode;
          if (parent) parent.childNodes = parent.childNodes.filter((child) => child !== node);
          return;
        }
        node.attrs = node.attrs.filter(({ name }) => name !== 'href');
      }
      for (const attribute of node.attrs) {
        const { name, value } = attribute;
        if (name.startsWith('on') || ['style', 'srcset', 'ping', 'formaction'].includes(name)) {
          throw new Error(`JS-loop document has unsupported attribute: ${name}`);
        }
        if (['src', 'href', 'poster', 'action', 'background'].includes(name) && !value.startsWith('#')) {
          const path = localReference(value);
          if (!path || !assets.has(path)) throw new Error(`JS-loop document references an unstaged file: ${value}`);
          attribute.value = `./${path}`;
        }
      }
    }
    if ('childNodes' in node) for (const child of [...node.childNodes]) walk(child);
  }
  walk(document);
  if (scripts !== 1) throw new Error(`JS-loop document expected one entry script, found ${scripts}`);
  for (const id of config.runtime.viewport.canvases) {
    if (!canvases.has(id)) throw new Error(`JS-loop document is missing canvas ${id}`);
  }
  for (const href of config.omitLinks) {
    if (!removed.has(href)) throw new Error(`JS-loop document no longer has the declared removable link: ${href}`);
  }
  return serialize(document);
}

function gamePlugin(
  config: Stage,
  inputs: ReadonlyMap<string, Buffer>,
  replacements: ReadonlyMap<string, string>,
): Plugin {
  function findModule(path: string): string {
    const candidates = [path, ...['.ts', '.mts', '.js', '.mjs', '.json'].map((extension) => path + extension)];
    if (path.endsWith('.js')) candidates.push(path.slice(0, -3) + '.ts');
    const resolved = candidates.find(
      (candidate) => jsLoopPathSchema.safeParse(candidate).success && inputs.has(candidate),
    );
    if (!resolved || !moduleLoaders[posix.extname(resolved)])
      throw new Error(`JS-loop import is not a pinned module: ${path}`);
    return resolved;
  }
  return {
    name: NAMESPACE,
    setup(build) {
      build.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
        if (kind === 'entry-point') return { path: findModule(path), namespace: NAMESPACE };
        const resolved =
          path.startsWith('./') || path.startsWith('../')
            ? posix.normalize(posix.join(posix.dirname(importer), path))
            : Object.hasOwn(config.imports, path)
              ? config.imports[path]
              : undefined;
        if (!resolved) throw new Error(`JS-loop import is undeclared in ${importer}: ${path}`);
        return { path: findModule(resolved), namespace: NAMESPACE };
      });
      build.onLoad({ filter: /.*/, namespace: NAMESPACE }, ({ path }) => ({
        contents: replacements.get(path) ?? requirePin(inputs, path),
        loader: moduleLoaders[posix.extname(path)],
      }));
    },
  };
}

async function bundle(config: Stage, inputs: Map<string, Buffer>) {
  const sources = new Map(config.transforms.map(({ path }) => [path, requirePin(inputs, path).toString('utf8')]));
  const replacements = transformJsLoopModules(sources, config.transforms);
  const shared = {
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    logLevel: 'silent',
  } as const;
  const sourceBuild = {
    ...shared,
    define: { 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' },
    plugins: [gamePlugin(config, inputs, replacements)],
  };
  const game = await build({
    ...sourceBuild,
    entryPoints: [config.game],
    outfile: GAME,
    metafile: true,
  });
  for (const { path } of config.transforms) {
    if (!Object.hasOwn(game.metafile.inputs, `${NAMESPACE}:${path}`))
      throw new Error(`JS-loop transformed module is outside the entry graph: ${path}`);
  }
  const workerSources: Record<string, string> = {};
  const workers = new Map<string, Uint8Array>();
  for (const [id, entry] of Object.entries(config.workers)) {
    requirePin(inputs, entry);
    const name = `jsloop-worker-${id}.js`;
    const worker = await build({ ...sourceBuild, format: 'iife', entryPoints: [entry], outfile: name });
    const [output] = worker.outputFiles;
    if (!output || worker.outputFiles.length !== 1 || output.contents.byteLength > 2 * 1024 * 1024) {
      throw new Error(`JS-loop worker must be a self-contained script within its size budget: ${id}`);
    }
    workerSources[id] = output.text;
    workers.set(name, output.contents);
  }
  const bootstrap = await build({
    ...shared,
    outfile: BOOT,
    define: { __GM_BUILD__: JSON.stringify(config.build) },
    stdin: {
      // Configure frame-local validation before the shared bridge constructs its classic object schemas.
      contents: `import { config } from 'zod/v4/core';\nconfig({ jitless: true });\nvoid import('@gm/sdk/shim-jsloop').then(({ bootJsLoop }) => bootJsLoop(${JSON.stringify(config.runtime)}, ${JSON.stringify(config.manifest)}, { build: ${JSON.stringify(config.build)}, workerSources: ${JSON.stringify(workerSources)} })).catch(reportError);`,
      resolveDir: dirname(fileURLToPath(import.meta.url)),
      sourcefile: 'jsloop-boot.ts',
      loader: 'ts',
    },
  });
  return {
    game: game.outputFiles[0]!.contents,
    bootstrap: bootstrap.outputFiles[0]!.contents,
    workers,
    modules: Object.keys(game.metafile.inputs)
      .map((name) => name.slice(NAMESPACE.length + 1))
      .sort(),
  };
}

export const jsloopStage: ShimStageV1<JsLoopStageConfigV1> = {
  family: 'jsloop',
  protocolVersion: 1,
  async stage(input, pins) {
    const config = stageSchema.parse(input);
    if (config.runtime.sourceRevision !== pins.upstreamVersion)
      throw new Error('JS-loop source revision does not match its stage pins');
    if (!config.transforms.some(({ expect }) => Boolean(expect.afterDraw)))
      throw new Error('JS-loop stage requires a pinned first-draw site');
    if (new Set(config.transforms.map(({ path }) => path)).size !== config.transforms.length)
      throw new Error('JS-loop stage profile repeats a module');
    const workers = Object.keys(config.workers);
    const referenced = new Set(config.transforms.flatMap((profile) => Object.values(profile.workers ?? {})));
    if (workers.length > 8 || workers.some((id) => !referenced.has(id)) || referenced.size !== workers.length) {
      throw new Error('JS-loop worker declarations must match the staged transform profiles');
    }
    for (const profile of config.transforms) {
      for (const [reference, id] of Object.entries(profile.workers ?? {})) {
        if (posix.join(posix.dirname(profile.path), reference) !== config.workers[id]) {
          throw new Error(`JS-loop worker path does not match its declared entry: ${profile.path} → ${reference}`);
        }
      }
    }
    const workerFiles = new Set(workers.map((id) => `jsloop-worker-${id}.js`));
    const source = await realpath(config.sourceDir);
    const output = resolve(config.outputDir);
    const outputToSource = relative(output, source);
    if (
      !outputToSource ||
      (outputToSource !== '..' && !outputToSource.startsWith(`..${sep}`) && !isAbsolute(outputToSource))
    ) {
      throw new Error('JS-loop stage output cannot replace its source tree');
    }
    const inputs = await readPins(source, pins.inputs);
    const copied = [...config.assets, ...config.notices];
    if (new Set(copied).size !== copied.length || copied.some((path) => GENERATED.has(path) || workerFiles.has(path)))
      throw new Error('JS-loop stage output names collide');
    const outputs = new Map<string, Uint8Array>(copied.map((path) => [path, requirePin(inputs, path)]));
    const document = stageDocument(requirePin(inputs, HTML).toString('utf8'), config, new Set(config.assets));
    const bundled = await bundle(config, inputs);
    outputs.set(HTML, Buffer.from(document));
    outputs.set(
      MANIFEST,
      Buffer.from(`${JSON.stringify(configureJsLoopManifest(config.manifest, config.runtime), null, 2)}\n`),
    );
    outputs.set(GAME, bundled.game);
    outputs.set(BOOT, bundled.bootstrap);
    for (const [path, content] of bundled.workers) outputs.set(path, content);
    const inventory = () =>
      [...outputs].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([path, data]) => ({ path, sha256: sha256(data) }));
    outputs.set(
      RECEIPT,
      Buffer.from(
        `${JSON.stringify(
          {
            version: 1,
            upstreamVersion: pins.upstreamVersion,
            inputs: [...pins.inputs].sort((a, b) => a.path.localeCompare(b.path, 'en')),
            moduleSources: bundled.modules,
            transforms: config.transforms,
            workers: config.workers,
            notices: config.notices,
            outputs: inventory(),
          },
          null,
          2,
        )}\n`,
      ),
    );

    await mkdir(dirname(output), { recursive: true });
    const temporary = await mkdtemp(join(dirname(output), '.jsloop-stage-'));
    let reserved = false;
    try {
      for (const [path, content] of outputs) {
        const file = join(temporary, path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, content, { flag: 'wx' });
      }
      await mkdir(output);
      reserved = true;
      await rename(temporary, output);
      reserved = false;
    } finally {
      if (reserved) await rmdir(output).catch(() => undefined);
      await rm(temporary, { recursive: true, force: true });
    }
    return { upstreamVersion: pins.upstreamVersion, outputs: inventory() };
  },
};
