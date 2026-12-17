#!/usr/bin/env node
// SQLite snapshot and restore for ops/bin/ogm-db (#3319). Uses node:sqlite only, so it needs no build.
// usage: ogm-db.mjs snapshot <db> <out>   online backup, integrity and foreign-key checks, <out>.manifest.json
//        ogm-db.mjs check <file>          re-checks a snapshot against its manifest, prints its sha256
//        ogm-db.mjs restore <file> <dir>  checked copy into an empty data dir as <dir>/ogm.sqlite3
// exit 0 ok; 1 failed check or error; 64 bad usage
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const fail = (message, code = 1) => {
  process.stderr.write(`ogm-db: ${message}\n`);
  process.exit(code);
};

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

// A failed integrity_check is fatal. Foreign-key violations are counted per "child -> parent" instead: prod already
// holds a few (budget_ledger rows of deleted jobs), and a cutover must carry them over unchanged, not stop on them.
function checkDatabase(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const integrity = db
      .prepare('PRAGMA integrity_check')
      .all()
      .map((row) => row.integrity_check);
    if (integrity.length !== 1 || integrity[0] !== 'ok') return { integrity, foreignKeys: {} };
    const foreignKeys = {};
    for (const row of db.prepare('PRAGMA foreign_key_check').all()) {
      const key = `${row.table} -> ${row.parent}`;
      foreignKeys[key] = (foreignKeys[key] ?? 0) + 1;
    }
    return { integrity: [], foreignKeys };
  } finally {
    db.close();
    // A read-only open of a WAL-mode file leaves an empty -wal and its -shm behind; a non-empty -wal is never touched.
    if (existsSync(`${path}-wal`) && statSync(`${path}-wal`).size === 0) {
      rmSync(`${path}-wal`);
      rmSync(`${path}-shm`, { force: true });
    }
  }
}

function reportForeignKeys(foreignKeys) {
  for (const [key, count] of Object.entries(foreignKeys)) {
    process.stderr.write(`ogm-db: warning: ${count} foreign-key violation(s) ${key}\n`);
  }
}

async function snapshot(src, out) {
  if (!existsSync(src)) fail(`no database at ${src}`);
  if (existsSync(out)) fail(`refusing to overwrite ${out}`);
  const partial = `${out}.partial`;
  rmSync(partial, { force: true });
  const source = new DatabaseSync(src, { readOnly: true });
  try {
    await backup(source, partial);
  } finally {
    source.close();
  }
  const { integrity, foreignKeys } = checkDatabase(partial);
  if (integrity.length > 0) {
    rmSync(partial, { force: true });
    fail(`snapshot failed integrity_check:\n${integrity.slice(0, 20).join('\n')}`);
  }
  reportForeignKeys(foreignKeys);
  chmodSync(partial, 0o600);
  renameSync(partial, out);
  const manifest = {
    file: basename(out),
    bytes: statSync(out).size,
    sha256: await sha256(out),
    source: resolve(src),
    takenAt: new Date().toISOString(),
    integrityCheck: 'ok',
    foreignKeyViolations: foreignKeys,
  };
  writeFileSync(`${out}.manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  return manifest;
}

async function check(file) {
  const manifestPath = `${file}.manifest.json`;
  if (!existsSync(manifestPath)) fail(`no manifest beside ${file}`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const actual = await sha256(file);
  if (actual !== manifest.sha256) fail(`sha256 mismatch for ${file}: manifest ${manifest.sha256}, file ${actual}`);
  const { integrity, foreignKeys } = checkDatabase(file);
  if (integrity.length > 0) fail(`${file} failed integrity_check:\n${integrity.slice(0, 20).join('\n')}`);
  if (JSON.stringify(foreignKeys) !== JSON.stringify(manifest.foreignKeyViolations)) {
    fail(`${file} foreign-key violations ${JSON.stringify(foreignKeys)} differ from its manifest`);
  }
  return { file: resolve(file), sha256: actual, bytes: statSync(file).size };
}

async function restore(file, dir) {
  if (existsSync(dir) && readdirSync(dir).length > 0) fail(`refusing to restore into non-empty ${dir}`);
  const checked = await check(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = join(dir, 'ogm.sqlite3');
  copyFileSync(file, `${target}.partial`);
  chmodSync(`${target}.partial`, 0o600);
  renameSync(`${target}.partial`, target);
  if ((await sha256(target)) !== checked.sha256) fail(`copy into ${dir} does not match the snapshot`);
  return { restored: target, sha256: checked.sha256, bytes: checked.bytes, from: checked.file, dir: dirname(target) };
}

// Snapshots are full copies of prod data: no file this tool writes is readable by anyone else, even briefly.
process.umask(0o077);
const [command, ...args] = process.argv.slice(2);
const commands = { snapshot: [snapshot, 2], check: [check, 1], restore: [restore, 2] };
const entry = commands[command];
if (!entry || args.length !== entry[1]) {
  fail('usage: ogm-db.mjs snapshot <db> <out> | check <file> | restore <file> <dir>', 64);
}
try {
  process.stdout.write(`${JSON.stringify(await entry[0](...args))}\n`);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
