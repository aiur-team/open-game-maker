import { createHash } from 'node:crypto';

import {
  ASSET_CHOICE_FILES,
  isEditorSave,
  StrictDesignDocSchema,
  type DesignDoc,
  type OfferContents,
} from '@ogm/contracts';

import type { GameRepository, GitHubRequest } from '../types.js';
import { canonical, designFiles } from './distribute-design.js';
import { readGameFolder, type FileChange, type FolderEntry } from './game-folder.js';
import { gitBlobSha, readText, type TreeEntry } from './git-data.js';

const FILES_SHOWN = 100;
const COMMITS_SHOWN = 50;
/* The lock and the credits follow from the assets that were chosen. */
export const isAssetFile = (path: string) =>
  [...ASSET_CHOICE_FILES, 'assets.lock.json', 'CREDITS.md'].includes(path.replace(/^ogm\//u, ''));
/** `scenes/cave.revs.jsonl` and its other files are the scene `cave`; `editor/fights/x.json` is a fight. */
const SAVED = /^(?:ogm\/)?(?:(scenes)\/([^/.]+)\.|editor\/(preset|fight)s\/([^/.]+)\.)/u;

export type State = {
  entries: FolderEntry[];
  text(entry: FolderEntry): Promise<string>;
  /** Set for a state that no commit holds: its design, and the files that design is in. */
  design?: { doc: DesignDoc; paths: string[] };
};
/** The files of one repository at one time. */
export type Side = { request: GitHubRequest; repository: GameRepository; state: State };
type Offered = {
  /** The commit of the original that the offer goes on top of. */
  before: Side;
  /** Other states that the one it goes to knows: a value that one of them has isn't counted. */
  known?: State[];
  /** What the copy offers. */
  after: Side;
  /** The files that differ. */
  changed: string[];
  /** Where the commits of the copy start that are not in the original yet, and where they end; neither where nobody may read them. */
  since?: string;
  base?: string;
};

export async function stateAt(request: GitHubRequest, repository: GameRepository, sha: string): Promise<State> {
  const { entries, truncated } = await readGameFolder({ request, repository, sha, gamePath: repository.path });
  if (truncated) throw new Error('game source tree is too large');
  return { entries, text: (entry) => readText(request, repository, entry.sha) };
}

/** All files that an offer changes in one name: what is taken must be what its owner was shown. */
export const digestOf = (changes: FileChange[]): string =>
  createHash('sha256')
    .update(JSON.stringify(changes.map(({ path, is }) => [path, is?.mode, is?.sha].join(' ')).sort()))
    .digest('hex');

/** A state with what is offered beside it. */
export function withChanges(
  state: State,
  { files, saves }: { files: { path: string; content: string }[]; saves: TreeEntry[] },
): State {
  const contents = new Map(files.map(({ content }) => [gitBlobSha(Buffer.from(content)), content]));
  const entries = new Map(state.entries.map((entry) => [entry.path, entry]));
  for (const { path, content } of files)
    entries.set(path, { path, mode: '100644', type: 'blob', sha: gitBlobSha(Buffer.from(content)) });
  for (const { path, mode, sha } of saves)
    if (sha === null) entries.delete(path);
    else entries.set(path, { path, mode, type: 'blob', sha });
  return {
    entries: [...entries.values()],
    text: async (entry) => contents.get(entry.sha) ?? state.text(entry),
  };
}

/** The files that hold the design. */
export async function designPathsOf(
  request: GitHubRequest,
  repository: GameRepository,
  state: State,
): Promise<string[]> {
  return state.design?.paths ?? (await designFiles(request, repository, state.entries)).entries.map(({ path }) => path);
}

/** The design in one document, whichever files hold it. */
export async function designOf(request: GitHubRequest, repository: GameRepository, state: State): Promise<DesignDoc> {
  if (state.design) return state.design.doc;
  const { entries } = await designFiles(request, repository, state.entries);
  const docs = await Promise.all(
    entries.map(async (entry): Promise<DesignDoc> => StrictDesignDocSchema.parse(JSON.parse(await state.text(entry)))),
  );
  return {
    schemaVersion: docs[0]?.schemaVersion ?? 1,
    globals: Object.assign({}, ...docs.map(({ globals }) => globals)) as DesignDoc['globals'],
    entities: Object.assign({}, ...docs.map(({ entities }) => entities)) as DesignDoc['entities'],
  };
}

const valuesOf = (doc: DesignDoc) =>
  new Map(
    (['globals', 'entities'] as const).flatMap((section) =>
      Object.entries(doc[section]).map(([key, value]): [string, string] => [`${section}/${key}`, canonical(value)]),
    ),
  );

/** `scene/cave` for a file of that scene; undefined for a file that is not of a scene, preset or fight. */
export function savedItem(path: string): string | undefined {
  const [, scenes, scene, kind, id] = SAVED.exec(path) ?? [];
  return scenes ? `scene/${scene}` : kind && `${kind}/${id}`;
}

/** The name that its maker gave to a scene, preset or fight; its id without one. */
export async function nameOf(state: State, kind: string, id: string): Promise<string> {
  const file = kind === 'scene' ? `scenes/${id}.settings.json` : `editor/${kind}s/${id}.json`;
  const entry = state.entries.find(({ path }) => path === file || path === `ogm/${file}`);
  if (!entry) return id;
  const { name, label } = JSON.parse(await state.text(entry)) as { name?: string; label?: string };
  return (kind === 'scene' ? name : label) || id;
}

async function savedChanges(paths: string[], before: State, after: State): Promise<OfferContents['saved']> {
  const keys = new Set(paths.map((path) => savedItem(path)!));
  const has = (state: State, key: string) => state.entries.some(({ path }) => savedItem(path) === key);
  return Promise.all(
    [...keys].sort().map(async (key) => {
      const [kind, id] = key.split('/') as ['scene' | 'preset' | 'fight', string];
      const [was, is] = [has(before, key), has(after, key)];
      return {
        kind,
        name: await nameOf(is ? after : before, kind, id),
        change: !is ? 'deleted' : was ? 'changed' : 'new',
      };
    }),
  );
}

async function historyOf({
  after: { request, repository: copy },
  since,
  base,
}: Offered): Promise<OfferContents['history']> {
  if (since === undefined || base === undefined) return { commits: [], count: 0 };
  const at = { owner: copy.owner, repo: copy.name, basehead: `${since}...${base}`, per_page: 100 };
  const route = 'GET /repos/{owner}/{repo}/compare/{basehead}';
  type Page = { total_commits: number; commits: { commit: { message: string; author: { date: string } } }[] };
  const { data } = await request<Page>(route, at);
  /* GitHub gives the oldest first. */
  const last = Math.ceil(data.total_commits / at.per_page);
  const pages = [data];
  if (last > 1) for (const page of [last - 1, last]) pages.push((await request<Page>(route, { ...at, page })).data);
  const commits = (last > 1 ? pages.slice(1) : pages).flatMap((page) => page.commits);
  return {
    count: data.total_commits,
    commits: commits
      .reverse()
      .slice(0, COMMITS_SHOWN)
      .map(({ commit }) => ({ subject: commit.message.split('\n')[0]!, at: commit.author.date })),
  };
}

/** Choosing music makes the studio write a size limit into the game's manifest, which is no code of its maker. */
async function onlyBudgets(path: string, before: State, after: State): Promise<boolean> {
  if (!/^(?:ogm\/)?gm\.manifest\.json$/u.test(path)) return false;
  const [from, to] = [before, after].map((state) => state.entries.find((entry) => entry.path === path));
  if (from?.type !== 'blob' || to?.type !== 'blob' || from.mode !== to.mode) return false;
  const rest = (text: string) =>
    canonical({ ...(JSON.parse(text) as Record<string, unknown>), assetBudgets: undefined });
  try {
    return rest(await before.text(from)) === rest(await after.text(to));
  } catch {
    return false;
  }
}

/** Says in the words of its makers what an offer changes. */
export async function offerContents(offered: Offered): Promise<OfferContents> {
  const { before: from, after: to, known = [], changed } = offered;
  const [before, after] = [from.state, to.state];
  const states = [before, ...known];
  const was = await Promise.all(
    states.map(async (state) => valuesOf(await designOf(from.request, from.repository, state))),
  );
  const is = valuesOf(await designOf(to.request, to.repository, after));
  const design = new Set([
    ...(await designPathsOf(from.request, from.repository, before)),
    ...(await designPathsOf(to.request, to.repository, after)),
  ]);
  const scenery = 'scenery.json';
  const rest = changed.filter(
    (path) => !design.has(path) && !isEditorSave(path) && !isAssetFile(path) && path !== scenery,
  );
  const budgets = await Promise.all(rest.map((path) => onlyBudgets(path, before, after)));
  const code = rest.filter((_, at) => !budgets[at]);
  const keys = new Set([...was.flatMap((each) => [...each.keys()]), ...is.keys()]);
  const values = [...keys].filter((key) => was.every((each) => each.get(key) !== is.get(key))).length;
  return {
    values: values + (changed.includes(scenery) ? 1 : 0),
    saved: await savedChanges(changed.filter(isEditorSave), before, after),
    assets: changed.some(isAssetFile) || budgets.includes(true),
    code: { files: code.slice(0, FILES_SHOWN), count: code.length },
    history: await historyOf(offered),
  };
}
