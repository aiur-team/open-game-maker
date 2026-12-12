import { realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { build } from 'esbuild';

import { assertNoSymlinks } from '../commands/build/assets/files.js';
import { resolvePortableWorkerModule } from '../portable-check-source.js';

/** Produce one import-free module from the same checked game snapshot as the Mini entry. */
export async function buildPortableWorker(cwd: string, worker: { entry: string; file: string }): Promise<Buffer> {
  const root = await realpath(cwd);
  const entry = join(root, worker.entry);
  await assertNoSymlinks(root, entry);
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile: worker.file,
    format: 'esm',
    platform: 'browser',
    target: 'es2020',
    supported: { 'top-level-await': true },
    // Type-only specifiers must not preserve side-effect imports from the project's TypeScript settings.
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: false } },
    bundle: true,
    write: false,
    metafile: true,
    logLevel: 'silent',
    plugins: [
      {
        name: 'portable-worker-source',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ importer, kind, path }) => {
            if (kind === 'entry-point') return;
            const from = relative(root, importer);
            const module = kind === 'import-statement' ? resolvePortableWorkerModule(root, from, path) : undefined;
            if (!module) throw new Error(`Mini worker import "${path}" in ${from} must name checked local source`);
            return { path: join(root, module) };
          });
        },
      },
    ],
  });
  if (result.outputFiles.length !== 1 || Object.values(result.metafile.outputs).some(({ imports }) => imports.length)) {
    throw new Error(`${worker.entry} must bundle into one self-contained ${worker.file} module`);
  }
  return Buffer.from(result.outputFiles[0]!.contents);
}
