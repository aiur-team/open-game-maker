#!/usr/bin/env node
/**
 * Every design published as a Claude artifact lands in this repository by itself (#3945, Kevin 2026-12-22: "this
 * should never be a step agents can forget, codify and make deterministic"). `.claude/settings.json` runs this after
 * each artifact tool call and before a session stops.
 *
 * After a publish it finds the design's place in prototypes/ui/sources.json and puts the published files on the open
 * "Published designs" pull request. When it can't, the publish call answers with an error that says what to do, and
 * the session is held back from stopping until it is done.
 *
 *   node scripts/design/publish-hook.mjs take <artifact> <screen>   it is the design of this app screen
 *   node scripts/design/publish-hook.mjs skip <artifact>            it is not a design of an app screen
 *   node scripts/design/publish-hook.mjs retry | status
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { fileAt, startPoint } from './land.mjs';
import { copyOf, landPublished, newerFiles, sourcesAt, stateDir, writtenFiles } from './published.mjs';

const ROOT = process.env.OGM_DESIGN_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ME = 'node scripts/design/publish-hook.mjs';
const WRITES =
  /^(publish_files|publish_version|edit_version|create_from_type|copy_file|db_write|db_write_files|db_str_replace|upload_asset|Artifact)$/;
const READS = /^(read_artifact|read_file|list_files)$/;
const HOLDS = 3;

const pendingFile = (slug) => join(stateDir(ROOT), 'pending', `${slug}.json`);
const readJson = (path, otherwise) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : otherwise);
function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}
export function pendingDesigns() {
  const folder = join(stateDir(ROOT), 'pending');
  return existsSync(folder) ? readdirSync(folder).map((name) => readJson(join(folder, name))) : [];
}
const skipped = () => readJson(join(stateDir(ROOT), 'skipped.json'), []);

/** The text blocks of a tool's answer, whichever way the client hands them over. */
function answerTexts(answer) {
  if (typeof answer === 'string') return [answer];
  const blocks = Array.isArray(answer) ? answer : (answer?.content ?? [answer]);
  return blocks.map((block) => (typeof block === 'string' ? block : (block?.text ?? JSON.stringify(block ?? ''))));
}

function summaryOf(texts) {
  for (const text of texts) {
    try {
      const value = JSON.parse(text.slice(text.indexOf('{')));
      if (value.slug || value.files || value.content_type) return value;
    } catch {
      /* not the summary block */
    }
  }
  return {};
}

const uuidOf = (id, sources) =>
  Object.keys(sources).find((slug) => slug === id || (id && sources[slug].url?.endsWith(`/${id.split('/').pop()}`))) ??
  id;

function howTo(pending) {
  const name = `"${pending.title ?? pending.slug}" (${pending.url ?? pending.slug})`;
  if (pending.need === 'classify')
    return [
      `The artifact ${name} is not in the repository's list of designs.`,
      `If it shows a screen of the app: ${ME} take ${pending.slug} <screen-name>`,
      `If it doesn't: ${ME} skip ${pending.slug}`,
    ].join('\n');
  if (pending.need === 'list')
    return `The design ${name} changed in a way this hook can't see. Call list_files for ${pending.slug} now; the hook does the rest.`;
  if (pending.need === 'read')
    return `The design ${name} is published but not in the repository yet. Read these files now, one read_file or read_artifact call each; the hook saves them:\n${pending.unread.join('\n')}`;
  return [
    `The design ${name}, version ${pending.version}, is published but NOT in the repository: ${pending.error}`,
    `Fix the cause, then: ${ME} retry`,
  ].join('\n');
}

/** Keeps the work for later and tells the session, as an error it has to act on. */
function hold(pending, need, more = {}) {
  const next = { ...pending, need, held: 0, ...more };
  writeJson(pendingFile(pending.slug), next);
  return { error: howTo(next) };
}

function settle(pending, source) {
  const copy = copyOf(ROOT, pending.slug);
  const files = new Map(pending.changed.map((path) => [path, copy.read(path)]));
  const date = new Date().toISOString().slice(0, 10);
  try {
    const { url } = landPublished(ROOT, { ...pending, date, files, source });
    rmSync(pendingFile(pending.slug), { force: true });
    return { done: url ? `The design is in the repository: ${url}` : 'The repository already has this design.' };
  } catch (error) {
    return hold(pending, 'land', {
      source,
      error: String(error.stderr || error.message)
        .trim()
        .slice(-600),
    });
  }
}

function afterWrite(tool, input, answer, session) {
  const summary = summaryOf(answerTexts(answer));
  if (!summary.slug || !summary.version) return {};
  const { slug, version } = summary;
  const start = startPoint(ROOT);
  const source = sourcesAt(ROOT, start)[slug];
  if (source?.design === false || skipped().includes(slug)) return {};
  if (!source && !/^(publish_|edit_version|Artifact)/.test(tool)) return {}; /* nothing is drawn in it yet */
  const copy = copyOf(ROOT, slug);
  const before = (path) => copy.read(path) ?? (source?.canvas ? fileAt(ROOT, start, `${source.canvas}/${path}`) : null);
  const { files, unread } = writtenFiles(tool, input, before);
  for (const [path, bytes] of files) if (bytes) copy.write(path, bytes);
  const old = readJson(pendingFile(slug), { changed: [] });
  const changed = [...new Set([...old.changed, ...files.keys()])];
  const title = summary.title ?? input.title ?? source?.title ?? old.title;
  const pending = { slug, version, title, url: summary.url, session, changed };
  if (!source) return hold(pending, 'classify');
  if (unread.includes('every changed file')) return hold(pending, 'list');
  if (unread.length) return hold(pending, 'read', { unread });
  return settle(pending, source);
}

/** A read of a design that is waiting for its files, or of the list that says which files are newer. */
function afterRead(tool, input, answer) {
  const start = () => startPoint(ROOT);
  const texts = answerTexts(answer);
  const summary = summaryOf(texts);
  const waiting = pendingDesigns().find((one) => [one.slug, one.url, one.url?.split('/').pop()].includes(input.slug));
  if (!waiting) return {};
  if (tool === 'list_files' && waiting.need === 'list') {
    const source = sourcesAt(ROOT, start())[waiting.slug];
    const unread = newerFiles(ROOT, start(), source, summary.files ?? []);
    if (unread.length) return hold({ ...waiting, version: summary.version ?? waiting.version }, 'read', { unread });
    return settle({ ...waiting, version: summary.version ?? waiting.version }, source);
  }
  const path = tool === 'read_artifact' ? 'index.html' : input.path;
  if (waiting.need !== 'read' || !waiting.unread.includes(path) || summary.next_offset) return {};
  const wrapped = /<(untrusted-document-[0-9a-f]+)>([\s\S]*)<\/\1>/;
  const body = texts
    .filter((text) => !text.startsWith('{'))
    .map((text) => wrapped.exec(text)?.[2])
    .find(Boolean);
  if (body == null) return {};
  copyOf(ROOT, waiting.slug).write(path, Buffer.from(body));
  const unread = waiting.unread.filter((one) => one !== path);
  const next = { ...waiting, unread, changed: [...new Set([...waiting.changed, path])] };
  if (unread.length) return hold(next, 'read', { unread });
  return settle(next, sourcesAt(ROOT, start())[waiting.slug]);
}

/** Holds the session back while one of its published designs is not in the repository. */
export function beforeStop(session) {
  const open = pendingDesigns().filter((one) => one.session === session && (one.held ?? 0) < HOLDS);
  for (const one of open) writeJson(pendingFile(one.slug), { ...one, held: (one.held ?? 0) + 1 });
  return open.length ? { decision: 'block', reason: open.map(howTo).join('\n\n') } : null;
}

export function afterTool(event) {
  const tool = event.tool_name.split('__').pop();
  if (WRITES.test(tool)) return afterWrite(tool, event.tool_input ?? {}, event.tool_response, event.session_id);
  if (READS.test(tool)) return afterRead(tool, event.tool_input ?? {}, event.tool_response);
  return {};
}

function report({ error, done }) {
  if (done) {
    const hookSpecificOutput = { hookEventName: 'PostToolUse', additionalContext: done };
    process.stdout.write(JSON.stringify({ hookSpecificOutput }));
  }
  if (!error) return;
  process.stderr.write(`${error}\n`);
  process.exitCode = 2;
}

function runHook() {
  const event = JSON.parse(readFileSync(0, 'utf8'));
  if (event.hook_event_name === 'PostToolUse') return report(afterTool(event));
  const held = beforeStop(event.session_id);
  if (held) process.stdout.write(JSON.stringify(held));
}

function command([name, id, screen]) {
  const waiting = pendingDesigns();
  if (name === 'status')
    return process.stdout.write(waiting.map((one) => `${howTo(one)}\n`).join('\n') || 'nothing waits\n');
  if (name === 'retry') {
    const ready = waiting.filter((one) => one.need === 'land');
    return ready.forEach((one) => say(settle(one, one.source)));
  }
  const one = waiting.find(
    (pending) => pending.slug === uuidOf(id, Object.fromEntries(waiting.map((p) => [p.slug, p]))),
  );
  if (!one) throw new Error(`no published artifact ${id ?? ''} is waiting; see: ${ME} status`);
  if (name === 'skip') {
    writeJson(join(stateDir(ROOT), 'skipped.json'), [...new Set([...skipped(), one.slug])]);
    return rmSync(pendingFile(one.slug));
  }
  if (name !== 'take' || !screen)
    throw new Error(`usage: ${ME} take <artifact> <screen> | skip <artifact> | retry | status`);
  say(settle({ ...one, changed: copyOf(ROOT, one.slug).list() }, { title: one.title, url: one.url, screen }));
}

function say({ error, done }) {
  process[error ? 'stderr' : 'stdout'].write(`${error ?? done}\n`);
  if (error) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) command(process.argv.slice(2));
  else runHook();
}
