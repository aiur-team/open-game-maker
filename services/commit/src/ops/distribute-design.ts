import { AssetsLockSchema, StrictDesignDocSchema, gameSourcePath, type DesignDoc } from '@ogm/contracts';
import { sceneryFromDesign } from '@gm/sdk/scenery';
import { DESIGN_DIR_NON_DOCS } from '@gm/sdk/vite';
import type { GameRepository, GitHubRequest } from '../types.js';
import { readGameFolder, type FolderEntry } from './game-folder.js';
import { keepLayout } from './keep-layout.js';

const nonDocs = new Set(DESIGN_DIR_NON_DOCS);
const VITE_CONFIG = /^vite\.config\.[cm]?[jt]s$/u;
/* The form every game's vite config passes to gmBuildArtifacts: `designDir: fileURLToPath(new URL('./design/', …))`. */
const DESIGN_DIR = /designDir:\s*fileURLToPath\(\s*new URL\(\s*['"]\.\/([A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)\/?['"]/gu;

/* Key order is not content: the built artifact orders keys its own way, and rewriting an unchanged file churned all
 * 676 lines of Blobs' level.json into a fold commit that reviewers read as an older copy (58c7f00a, og#1641). */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
}

async function readBlob(request: GitHubRequest, repository: GameRepository, entry: FolderEntry, what: string) {
  if (entry.type !== 'blob' || entry.mode !== '100644') throw new Error(`invalid ${what}: ${entry.path}`);
  const blob = await request<{ content: string; encoding: string }>('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
    ...repository,
    repo: repository.name,
    file_sha: entry.sha,
  });
  if (blob.data.encoding !== 'base64') throw new Error(`invalid ${what} encoding: ${entry.path}`);
  return Buffer.from(blob.data.content, 'base64').toString('utf8');
}

/*
 * The folder the game's build folds its design from: the `designDir` its vite config gives gmBuildArtifacts, else
 * `design`. Blobs keeps its design docs in `design/game/` (og#1641: every Blobs release failed with "invalid design
 * file: design/code-credits.json" because this read `design/`, which holds Blobs' mocks and two symlinks).
 */
async function designSourceDir(request: GitHubRequest, repository: GameRepository, entries: FolderEntry[]) {
  const config = entries.find(({ path }) => VITE_CONFIG.test(path));
  if (!config) return 'design';
  const source = await readBlob(request, repository, config, 'vite config');
  if (!source.includes('designDir')) return 'design';
  /* Exactly one: a second (say a commented-out old one) could fold into the wrong folder. */
  const matches = [...source.matchAll(DESIGN_DIR)];
  if (matches.length !== 1)
    throw new Error(`${config.path}: designDir is not one literal ./<folder>/ URL (letters, digits, _ and - only)`);
  return matches[0]![1]!;
}

/** The documents that a game's build folds its design from, and the folder they are in. */
export async function designFiles(request: GitHubRequest, repository: GameRepository, files: FolderEntry[]) {
  const dir = `${await designSourceDir(request, repository, files)}/`;
  const entries = files.filter((entry) => {
    const name = entry.path.startsWith(dir) ? entry.path.slice(dir.length) : '';
    return /^[^/]+\.json$/u.test(name) && !nonDocs.has(name);
  });
  return { dir, entries };
}

/** Split the effective artifact back over the source documents that own its keys. */
export async function distributeDesign(
  request: GitHubRequest,
  repository: GameRepository,
  base: string,
  effective: DesignDoc,
) {
  const folder = await readGameFolder({ request, repository, sha: base, gamePath: repository.path });
  if (folder.truncated) throw new Error('design source tree is truncated');
  const { dir, entries } = await designFiles(request, repository, folder.entries);
  const documents = await Promise.all(
    entries.map(async (entry) => {
      const text = await readBlob(request, repository, entry, 'design file');
      const doc = StrictDesignDocSchema.parse(JSON.parse(text));
      if (doc.schemaVersion !== effective.schemaVersion) throw new Error(`design schema mismatch: ${entry.path}`);
      return { path: entry.path, doc, before: canonical(doc), text };
    }),
  );
  const pending: DesignDoc = structuredClone(effective);
  const extraFiles: { path: string; content: string }[] = [];
  const generatedScenery =
    'scenery.settings' in effective.globals && !documents.some(({ doc }) => 'scenery.settings' in doc.globals);
  if (generatedScenery) {
    const lockEntry = folder.entries.find(({ path }) => path === 'assets.lock.json');
    if (!lockEntry || lockEntry.type !== 'blob' || lockEntry.mode !== '100644')
      throw new Error('scenery assets lock missing');
    const blob = await request<{ content: string; encoding: string }>(
      'GET /repos/{owner}/{repo}/git/blobs/{file_sha}',
      {
        ...repository,
        repo: repository.name,
        file_sha: lockEntry.sha,
      },
    );
    if (blob.data.encoding !== 'base64') throw new Error('invalid assets lock encoding');
    const lock = AssetsLockSchema.parse(JSON.parse(Buffer.from(blob.data.content, 'base64').toString('utf8')));
    extraFiles.push({
      path: gameSourcePath(repository.path, 'scenery.json'),
      content: `${JSON.stringify(sceneryFromDesign(effective, lock.assets), null, 2)}\n`,
    });
    for (const key of ['scenery.settings', 'scenery.lighting', 'scenery.terrain', 'scenery.backdrop'])
      delete pending.globals[key];
    for (const [id, entity] of Object.entries(pending.entities))
      if (entity.prefab.startsWith('scenery:')) delete pending.entities[id];
  }
  const seenGlobals = new Set<string>();
  const seenEntities = new Set<string>();
  for (const { doc } of documents) {
    for (const [section, seen] of [
      ['globals', seenGlobals],
      ['entities', seenEntities],
    ] as const) {
      for (const key of Object.keys(doc[section])) {
        if (seen.has(key)) throw new Error(`duplicate design ${section} key: ${key}`);
        seen.add(key);
        if (Object.hasOwn(effective[section], key)) {
          // The two sections have different value types; copying via entries preserves their values.
          Object.assign(doc[section], { [key]: effective[section][key] });
          delete pending[section][key];
        } else delete doc[section][key];
      }
    }
  }
  let destination = documents.find(({ path }) => path === `${dir}design.json`);
  if (!destination && (Object.keys(pending.globals).length || Object.keys(pending.entities).length)) {
    destination = {
      path: `${dir}design.json`,
      doc: { schemaVersion: effective.schemaVersion, globals: {}, entities: {} },
      before: '',
      text: '',
    };
    documents.push(destination);
  }
  if (destination) {
    Object.assign(destination.doc.globals, pending.globals);
    Object.assign(destination.doc.entities, pending.entities);
  }
  return [
    ...extraFiles,
    ...documents
      .filter(({ doc, before }) => canonical(doc) !== before)
      .map(({ path, doc, text }) => ({
        path: gameSourcePath(repository.path, path),
        content: text ? keepLayout(text, doc) : `${JSON.stringify(doc, null, 2)}\n`,
      })),
  ];
}
