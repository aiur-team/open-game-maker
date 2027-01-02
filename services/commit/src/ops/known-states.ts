import { isEditorSave, type DesignDoc } from '@ogm/contracts';

import { mergeText } from '../merge-text.js';
import type { GameRepository, GitHubRequest } from '../types.js';
import { canonical } from './distribute-design.js';
import { madeFrom } from './exchange-messages.js';
import { changedPaths, type FolderEntry } from './game-folder.js';
import { gitBlobSha } from './git-data.js';
import { mergeJson } from './merge-json.js';
import { designOf, designPathsOf, isAssetFile, savedItem, stateAt, type State } from './offer-contents.js';
import { statusOf } from './save-version.js';
import { findCommit } from './stored-commit.js';

type Target = { request: GitHubRequest; repository: GameRepository };

/**
 * What a copy and its original had of each other before a merge. What one of the `last` states has is no news, and
 * something is unchanged only when all states have it: so nothing that one of the two changed is lost unasked.
 */
export type Known = {
  /** The last state that both have. Two when an offer and a takeover crossed: they differ where each holds another one. */
  last: State[];
  /** For a takeover: the same without the copy's own offers. What their maker changed there is the maker's own still. */
  own: State[];
};
export const allOf = ({ last, own }: Known): State[] => [...last, ...own];

/** The commit that two share last; undefined when they share none. */
export async function lastShared({ request, repository }: Target, one: string, other: string) {
  const at = { owner: repository.owner, repo: repository.name, basehead: `${one}...${other}`, per_page: 1 };
  const route = 'GET /repos/{owner}/{repo}/compare/{basehead}';
  try {
    return (await request<{ merge_base_commit: { sha: string } }>(route, at)).data.merge_base_commit.sha;
  } catch (error) {
    if (statusOf(error) === 404) return undefined;
    throw error;
  }
}

const fact = (entry: FolderEntry | undefined) => entry && `${entry.mode} ${entry.sha}`;
const isPlainFile = (entry: FolderEntry | undefined) => entry?.type === 'blob' && entry.mode !== '120000';

/** One file that two commits changed in two ways. What only one of them can hold is as `second` or the first has it. */
async function joinFile(path: string, states: State[], second: boolean): Promise<FolderEntry | string | undefined> {
  const entries = states.map((state) => state.entries.find((entry) => entry.path === path));
  const chosen = entries[second ? 2 : 1];
  if (!entries[1] || !entries[2] || !entries.every((entry) => !entry || isPlainFile(entry))) return chosen;
  const [base, one, other] = await Promise.all(entries.map((entry, at) => entry && states[at]!.text(entry)));
  if (isAssetFile(path))
    try {
      const [from, mine, theirs] = [base, one, other].map((text) => text && (JSON.parse(text) as unknown));
      return `${JSON.stringify(
        mergeJson({ last: [from], own: [] }, mine, theirs, (_, ours, its) => (second ? its : ours)),
        null,
        2,
      )}\n`;
    } catch {
      return chosen;
    }
  /* As git does: the places that clash hold both, so that no state is like them. */
  return (base === undefined ? undefined : await mergeText(base, one!, other!, 'both')) ?? chosen;
}

/** The state that holds what two commits changed since `base`. */
async function join(target: Target, base: State, one: State, other: State, second: boolean): Promise<State> {
  const states = [base, one, other];
  const maps = states.map(({ entries }) => new Map(entries.map((entry) => [entry.path, entry])));
  const from = new Map<string, State>();
  const texts = new Map<string, string>();
  const entries: FolderEntry[] = [];
  for (const path of new Set(maps.flatMap((map) => [...map.keys()]))) {
    const found = maps.map((map) => map.get(path));
    const [was, mine, theirs] = found.map(fact);
    const keep = mine === theirs || theirs === was ? 1 : mine === was ? 2 : undefined;
    const joined = keep
      ? found[keep]
      : isEditorSave(path)
        ? found[second ? 2 : 1]
        : await joinFile(path, states, second);
    if (joined === undefined) continue;
    if (typeof joined === 'string') {
      const entry = { ...found[1]!, sha: gitBlobSha(Buffer.from(joined)) };
      texts.set(entry.sha, joined);
      entries.push(entry);
    } else {
      entries.push(joined);
      from.set(joined.sha, joined === found[1] ? one : other);
    }
  }
  const docs = await Promise.all(states.map((state) => designOf(target.request, target.repository, state)));
  const settle = (_: unknown, ours: unknown, its: unknown) => (second ? its : ours);
  const paths = await Promise.all([one, other].map((each) => designPathsOf(target.request, target.repository, each)));
  return {
    entries,
    text: async (entry) => texts.get(entry.sha) ?? (from.get(entry.sha) ?? one).text(entry),
    design: {
      doc: mergeJson({ last: [docs[0]], own: [] }, docs[1], docs[2], settle) as DesignDoc,
      paths: [...new Set(paths.flat())],
    },
  };
}

const NOTHING: State = {
  entries: [],
  text: async () => '',
  design: { doc: { schemaVersion: 1, globals: {}, entities: {} }, paths: [] },
};

/** What all these commits hold together: one state, or two that differ where the commits don't agree. */
async function together(target: Target, commits: string[]): Promise<State[]> {
  const [first, ...rest] = await Promise.all(commits.map((sha) => stateAt(target.request, target.repository, sha)));
  let [one, other] = [first!, first!];
  if (!rest.length) return [one];
  for (const [at, next] of rest.entries()) {
    const shared = await lastShared(target, commits[0]!, commits[at + 1]!);
    const base = shared === undefined ? NOTHING : await stateAt(target.request, target.repository, shared);
    [one, other] = [await join(target, base, one, next, false), await join(target, base, other, next, true)];
  }
  const docs = await Promise.all([one, other].map((state) => designOf(target.request, target.repository, state)));
  const agree = !changedPaths(one.entries, other.entries).length && canonical(docs[0]) === canonical(docs[1]);
  return agree ? [one] : [one, other];
}

/** The commits that these go on top of, without the offers of the copy. */
async function withoutOffers({ request, repository }: Target, commits: string[]): Promise<string[]> {
  const found = new Set<string>();
  const open = [...commits];
  for (let sha = open.shift(); sha; sha = open.shift()) {
    const commit = await findCommit(request, repository, sha);
    if (commit && madeFrom(commit.message)) open.push(...commit.parents.map((parent) => parent.sha));
    else found.add(sha);
  }
  return [...found];
}

/** What is known where something goes on top of `commits`. */
export async function knownAt(target: Target, commits: string[], takeover: boolean): Promise<Known> {
  const last = await together(target, commits);
  const before = takeover ? await withoutOffers(target, commits) : commits;
  return { last, own: String(before) === String(commits) ? [] : await together(target, before) };
}

const inAll = (lists: string[][]) => (lists[0] ?? []).filter((each) => lists.every((list) => list.includes(each)));
const itemsIn = (paths: string[]) => [...new Set(paths.filter(isEditorSave).map((path) => savedItem(path)!))];

/** The files in which a state holds something new. A scene, preset or fight counts as a whole. */
export function newsIn(known: Known, offered: State): string[] {
  const changes = known.last.map((state) => changedPaths(state.entries, offered.entries));
  const items = inAll(changes.map(itemsIn));
  const files = inAll(changes.map((paths) => paths.filter((path) => !isEditorSave(path))));
  const saves = new Set(changes.flat().filter((path) => isEditorSave(path) && items.includes(savedItem(path)!)));
  return [...files, ...saves].sort();
}
