import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { GmCommand } from './command.js';
import { scanCommands } from './registry.js';

const INDEX = '.command-index.json';
type FileStamp = [string, number, number, number, number, number];
type CommandIndex = { version: 1; files: FileStamp[]; commands: Record<string, string> };

function filesOf(dir: string): FileStamp[] {
  const files: FileStamp[] = [];
  for (const namespace of readdirSync(dir).sort()) {
    const ns = join(dir, namespace);
    if (!statSync(ns).isDirectory()) continue;
    for (const name of readdirSync(ns)
      .filter((item) => /\.(js|ts)$/.test(item) && !item.endsWith('.d.ts') && !/\.test\.(js|ts)$/.test(item))
      .sort()) {
      const file = join(ns, name);
      const s = statSync(file);
      files.push([relative(dir, file), s.size, s.mtimeMs, s.ctimeMs, s.dev, s.ino]);
    }
  }
  return files;
}

/** Build from the same full scan that checks every export and rejects duplicate command names. */
export async function writeCommandIndex(dir: string): Promise<void> {
  const before = filesOf(dir);
  const registry = await scanCommands(dir);
  const after = filesOf(dir);
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('commands changed while indexing');
  const commands = Object.fromEntries([...registry].map(([name, command]) => [name, relative(dir, command.file)]));
  const doc: CommandIndex = { version: 1, files: after, commands };
  const path = join(dir, INDEX);
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(doc), { flag: 'wx' });
    renameSync(tmp, path);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      /* no temporary file */
    }
    throw error;
  }
}

/** Load one known command only when the scanned tree still matches its build-time index. */
export async function indexedMatch(
  dir: string,
  argv: string[],
): Promise<{ command: GmCommand; rest: string[] } | null> {
  try {
    const doc = JSON.parse(readFileSync(join(dir, INDEX), 'utf8')) as CommandIndex;
    if (
      doc.version !== 1 ||
      !Array.isArray(doc.files) ||
      !doc.commands ||
      JSON.stringify(filesOf(dir)) !== JSON.stringify(doc.files)
    )
      return null;
    const indexedFiles = Object.values(doc.commands);
    if (
      indexedFiles.length !== doc.files.length ||
      new Set(indexedFiles).size !== indexedFiles.length ||
      indexedFiles.some((file) => typeof file !== 'string' || !doc.files.some((entry) => entry[0] === file))
    )
      return null;
    const words = argv.filter(
      (arg, at) => !arg.startsWith('-') && argv.slice(0, at).every((item) => !item.startsWith('-')),
    );
    for (let n = words.length; n > 0; n--) {
      const name = words.slice(0, n).join(' ');
      const file = doc.commands[name];
      if (typeof file !== 'string' || !doc.files.some((entry) => entry[0] === file)) continue;
      const mod = (await import(pathToFileURL(join(dir, file)).href)) as { command?: GmCommand };
      if (mod.command?.name !== name) return null;
      const command = { ...mod.command, file: join(dir, file) };
      return { command, rest: argv.slice(n) };
    }
  } catch {
    // A missing, stale, or damaged index must retain full directory discovery.
  }
  return null;
}
