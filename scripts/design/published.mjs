/**
 * What a publish call changed, and where that belongs in the repository (#3945). Reads the tool's own input and answer;
 * a copy of each published file stays in .git/ogm-designs, so a later small edit can be applied to it.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { fileAt, git, land } from './land.mjs';
import { sha256 } from './public-copy.mjs';
import { HOME, addDesign, publicFile } from './ui-home.mjs';

export const SOURCES = `${HOME}/sources.json`;

export const stateDir = (root) =>
  join(resolve(root, git(root, ['rev-parse', '--git-common-dir']).trim()), 'ogm-designs');

function writeUnder(folder, path, bytes) {
  const file = resolve(folder, path);
  if (!file.startsWith(`${resolve(folder)}/`)) throw new Error(`path leaves the artifact: ${path}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

/** The local copy of one artifact's files. */
export function copyOf(root, slug) {
  const folder = join(stateDir(root), 'files', slug);
  return {
    read: (path) => (existsSync(join(folder, path)) ? readFileSync(join(folder, path)) : null),
    write: (path, bytes) => writeUnder(folder, path, bytes),
    list: () =>
      existsSync(folder)
        ? readdirSync(folder, { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile())
            .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
        : [],
  };
}

function applyEdits(text, edits) {
  return edits.reduce((now, { old_text: from, new_text: to }) => {
    if (now === null || now.split(from).length !== 2) return null;
    return now.replace(from, () => to);
  }, text);
}

/** The files a publish call wrote: { files: Map(path -> bytes, null = removed), unread: [paths we could not get] }. */
export function writtenFiles(tool, input, before) {
  const files = new Map();
  const unread = [];
  const put = (path, bytes) => (bytes === null ? unread.push(path) : files.set(path, bytes));
  const disk = (path) => (path && existsSync(path) ? readFileSync(path) : null);
  if (tool === 'publish_files') {
    for (const file of input.files ?? []) put(file.as, disk(file.path));
    for (const path of input.remove ?? []) files.set(path, null);
  } else if (tool === 'publish_version') put('index.html', Buffer.from(input.content ?? ''));
  else if (tool === 'edit_version') {
    const path = input.path ?? 'index.html';
    const old = before(path);
    const text = old && applyEdits(old.toString('utf8'), input.edits ?? []);
    put(path, text == null ? null : Buffer.from(text));
  } else if (tool === 'Artifact' && input.file_path) put('index.html', disk(input.file_path));
  else unread.push('every changed file');
  return { files, unread };
}

/** Boards new to a canvas get their place in the repo's one-file-per-board registry. */
function newBoards(root, commit, folder, files) {
  const canvas = files.get('project/canvas.json');
  if (!canvas) return [];
  const { boards = {}, order = [] } = JSON.parse(canvas.toString('utf8'));
  const listed = git(root, ['ls-tree', '--name-only', commit, `${folder}/boards/`]).split('\n');
  let last = Math.max(
    0,
    ...listed.filter(Boolean).map((path) => Number(JSON.parse(fileAt(root, commit, path)).order ?? 0)),
  );
  const ids = order.length ? order : Object.keys(boards);
  return ids
    .filter((id) => boards[id] && files.has(`project/${id}`) && !listed.includes(`${folder}/boards/${id}.json`))
    .map((id) => {
      last += 1024;
      const entry = { id, order: last, board: boards[id] };
      return [`${folder}/boards/${id}.json`, Buffer.from(`${JSON.stringify(entry, null, 2)}\n`)];
    });
}

const isSkipped = (source, path) =>
  !path.startsWith('project/') ||
  path === 'project/canvas.json' ||
  (source.skip ?? []).some((prefix) => path.startsWith(prefix));

/** The repository files for a canvas. `source.live` keeps the hash of a file whose copy here had to be changed. */
function canvasFiles(root, commit, source, files, own) {
  const out = new Map(newBoards(root, commit, source.canvas, files));
  for (const [path, bytes] of files) {
    if (isSkipped(source, path)) continue;
    const place = `${source.canvas}/${path}`;
    const now = fileAt(root, commit, place);
    if (bytes === null) {
      if (now) out.set(place, null);
    } else if (!now || sha256(now) !== sha256(bytes)) {
      const copy = publicFile(path, bytes, own).bytes;
      out.set(place, copy);
      if (!copy.equals(bytes)) source.live = { ...source.live, [path]: sha256(bytes) };
    }
  }
  return out;
}

/** The repository files for a screen's own folder: its page and files, its version, its metadata. */
function screenFiles(root, commit, source, { slug, version, date }, files) {
  const temp = mkdtempSync(join(tmpdir(), 'ogm-design-'));
  const folder = `${HOME}/${source.screen}`;
  const bring = (path) => {
    const bytes = fileAt(root, commit, path);
    if (bytes) writeUnder(temp, path, bytes);
    return bytes;
  };
  try {
    bring(`${HOME}/own-pictures.json`);
    const old = bring(`${folder}/design.json`);
    for (const file of old ? JSON.parse(old).code : []) bring(`${folder}/${file}`);
    const others = new Map([...files].filter(([path, bytes]) => path !== 'index.html' && bytes !== null));
    const html = files.get('index.html');
    if (!old && !html) throw new Error('its page (index.html) is not among the files');
    const live = Object.fromEntries(
      [...files].filter(([, bytes]) => bytes).map(([path, bytes]) => [path, sha256(bytes)]),
    );
    source.live = { ...source.live, ...live };
    const from = { url: source.url, artifact: slug, version };
    const { design } = addDesign(source.screen, { html, others, title: source.title, source: from, date }, temp);
    return new Map(
      ['design.json', ...design.code].map((name) => [`${folder}/${name}`, readFileSync(join(temp, folder, name))]),
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Every content a file ever had in this repository, as SHA-256. */
function everHad(root, commit, path) {
  const log = git(root, ['log', '-m', '--format=', '--raw', '--no-abbrev', commit, '--', path]);
  const blobs = new Set(log.split('\n').flatMap((line) => line.replace(/^:+/, '').split(/[ \t]/).slice(2, 4)));
  return [...blobs]
    .filter((blob) => /^[0-9a-f]{40}$/.test(blob) && !/^0+$/.test(blob))
    .map((blob) => sha256(git(root, ['cat-file', 'blob', blob], { encoding: 'buffer' })));
}

/**
 * The files of a live artifact that the repository lacks: not its present content, and not an older one either, since
 * then the repository is ahead. `listing` is list_files' `files`.
 */
export function newerFiles(root, commit, source, listing) {
  if (git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true')
    throw new Error('this clone has no history to compare with: run git fetch --unshallow');
  return listing
    .filter((file) => !file.of_type && file.sha256 && source.live?.[file.path] !== file.sha256)
    .filter((file) => !source.canvas || !isSkipped(source, file.path))
    .filter((file) => source.screen || !everHad(root, commit, `${source.canvas}/${file.path}`).includes(file.sha256))
    .map((file) => file.path);
}

export const sourcesAt = (root, commit) => JSON.parse(fileAt(root, commit, SOURCES)?.toString('utf8') ?? '{}');

/** Lands one published version. `source` says where it belongs when the repository doesn't know the artifact yet. */
export function landPublished(root, { slug, version, date, files, source: given }) {
  const build = (commit) => {
    const sources = sourcesAt(root, commit);
    const source = { ...given, ...sources[slug] };
    const own = new Set(Object.keys(JSON.parse(fileAt(root, commit, `${HOME}/own-pictures.json`) ?? '{}')));
    const out = source.canvas
      ? canvasFiles(root, commit, source, files, own)
      : screenFiles(root, commit, source, { slug, version, date }, files);
    sources[slug] = { ...source, version };
    return out.set(SOURCES, Buffer.from(`${JSON.stringify(sources, null, 2)}\n`));
  };
  const name = given.title ?? slug;
  const message = `Design: ${name}, version ${version}\n\nCopied from ${given.url ?? slug} by the publish hook.\n\nRefs #3945\n`;
  return land(root, { build, message, title: 'Published designs' });
}
