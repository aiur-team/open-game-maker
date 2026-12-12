import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

import { build } from 'esbuild';
import ts from 'typescript';

import { assertNoSymlinks } from '../commands/build/assets/files.js';
import { isInlineTypeOnlyImport, resolvePortableWorkerModule } from '../portable-check-source.js';

function markInlineTypeImports(path: string, text: string): string {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  let contents = '';
  let offset = 0;
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !isInlineTypeOnlyImport(statement)) continue;
    const afterImport = statement.getStart(source) + 'import'.length;
    contents += `${text.slice(offset, afterImport)} type`;
    offset = afterImport;
  }
  return contents + text.slice(offset);
}

/** Produce one import-free module from the same checked game snapshot as the Mini entry. */
export async function buildPortableWorker(cwd: string, worker: { entry: string; file: string }): Promise<Buffer> {
  const root = await realpath(cwd);
  const entry = join(root, worker.entry);
  await assertNoSymlinks(root, entry);
  const tsconfig = ts.findConfigFile(
    dirname(entry),
    (file) => !relative(root, file).startsWith('..') && existsSync(file),
  );
  if (tsconfig) await assertNoSymlinks(root, tsconfig);
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile: worker.file,
    format: 'esm',
    platform: 'browser',
    target: 'es2020',
    supported: { 'top-level-await': true },
    // Apply the worker entry's project settings across the modules resolved by the plugin.
    ...(tsconfig ? { tsconfig } : { tsconfigRaw: {} }),
    bundle: true,
    write: false,
    metafile: true,
    logLevel: 'silent',
    plugins: [
      {
        name: 'portable-worker-source',
        setup(builder) {
          // Mark the imports the checker treats as type-only and let esbuild parse and erase them.
          builder.onLoad({ filter: /\.m?ts$/ }, async ({ path }) => ({
            contents: markInlineTypeImports(path, await readFile(path, 'utf8')),
            loader: 'ts',
            resolveDir: dirname(path),
          }));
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
