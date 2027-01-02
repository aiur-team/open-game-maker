import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import type { MergePlan, OfferContents, SceneDoc, SceneHead, SourceManifest } from '@ogm/contracts';

import { ensureMainBranch, resolveBranch, stableId } from '../../api/src/design/store.js';
import { manifest } from '../../api/test/forks-offer-fixtures.js';
import { asUser, type TestUser } from '../../api/test/helpers.js';
import { classifiedBuild, gravityControl, hash } from '../../api/test/release-fixtures.js';
import { ACCOUNT } from './two-makers-github.js';
import type { Machine } from './two-makers-world.js';

export type Value = 'world.gravity' | 'world.wind';
export type Game = { id: string; repository: string; owner: TestUser };
export type Plan = MergePlan & { targetBranchId: string };
type Design = { rev: number; buildId: string; doc: { globals: Record<string, unknown> } };
type Offer = { id: string; title: string; contents?: OfferContents };

const MAIN_JS = 'src/main.js';
/** The scene that the original starts with, so that both makers can change it. */
export const SCENE = 'scene-1';
const SCENE_FILE = `scenes/${SCENE}.scene.json`;
const sessionId = 'two-makers';
const parsed = <T>(text: string | null) => (text === null ? null : (JSON.parse(text) as T));
const controls = [gravityControl, { ...gravityControl, id: 'world.wind', label: 'Wind', path: '/globals/world.wind' }];
/** The app's database, for what no route gives or a faked part would write. This package has no `@ogm/db`. */
type Row = Record<string, string | number | null>;
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Two lines of code with enough between them for git to join a change of each. */
export const code = (jump: number, sky: string) =>
  [`export const jump = ${jump};`, '', '// one', '// two', '// three', '', `export const sky = '${sky}';`, ''].join(
    '\n',
  );

export const firstFiles = (gravity: number, wind: number, source: string) => ({
  'design/design.json': json({
    schemaVersion: 1,
    globals: { 'world.gravity': gravity, 'world.wind': wind },
    entities: {},
  }),
  'gm.manifest.json': '{}\n',
  'package.json': '{ "name": "harbour" }\n',
  /* It builds from the root of its own repository, so a copy gets one too. */
  '.ogm-build.json': '{}\n',
  'assets.lock.json': '{ "version": 1, "family": "simple-low-poly", "pov": "side", "assets": [] }\n',
  [MAIN_JS]: source,
});

/** What the makers change in the scene; null without a scene. */
export const orderOf = (head: { doc: SceneDoc } | null) =>
  head && ((head.doc.layers.extra as { order: number } | undefined)?.order ?? 0);

/** What the makers ask of the app, and its database. */
function requests({ deps, apiUrl, asked, blame }: Machine) {
  const insert = (table: string, row: Row) => {
    const names = Object.keys(row);
    const values = names.map((name) => `@${name}`);
    deps.sqlite.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${values.join(', ')})`).run(row);
  };
  const field = (table: string, column: string, id: string) =>
    deps.sqlite.prepare<[string], string>(`SELECT ${column} FROM ${table} WHERE id = ?`).pluck().get(id)!;

  /** Which side stopped a request, by the last thing that the API asked of the commit service for it. */
  function stopped(from: number): string {
    const last = asked.slice(from).at(-1);
    if (!last) return 'the app is wrong: it stopped this and asked nothing of the commit service';
    return blame(last) ?? `the app is wrong: it stopped this after the commit service did ${last.op.kind}`;
  }

  async function ask<T>(maker: TestUser, method: string, path: string, body?: object): Promise<T> {
    const from = asked.length;
    const response = await fetch(`${apiUrl}/api/v1/games/${path}`, {
      method,
      headers: { ...asUser(maker.userId), ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}\n${stopped(from)}`);
    return JSON.parse(text) as T;
  }
  const lease = async ({ id, owner }: Game, branch: string) =>
    (await ask<{ token: number }>(owner, 'POST', `${id}/branches/${branch}/lease`, { sessionId })).token;
  return { insert, field, ask, lease };
}
type Requests = ReturnType<typeof requests>;

/** Making, releasing and copying a game. */
function gameActions({ deps, github }: Machine, { insert, field, ask, lease }: Requests) {
  /** A game of the studio with a repository of its own. New Game's own test covers how one is made. */
  function register(owner: TestUser, slug: string): Game {
    const id = 'g_00000000-0000-4000-8000-000000000001';
    insert('games', {
      ...{ id, slug, owner_id: owner.userId, title: 'Harbour', visibility: 'listed', repo_visibility: 'private' },
      ...{ github_owner: ACCOUNT, github_repo: slug, github_path: '', created_at: new Date().toISOString() },
      copy_terms: JSON.stringify({ copies: 'allowed', reason: 'invented for this run' }),
    });
    ensureMainBranch(deps.sqlite, id, {});
    return { id, repository: slug, owner };
  }

  /** From here on everybody can find the game and copy it. */
  const list = ({ id, owner }: Game) => ask(owner, 'PATCH', id, { visibility: 'listed' });

  /** The builder's part, without a build: what it would leave behind for the files on main, opened in the editor. */
  async function build(game: Game): Promise<string> {
    const { branch, text } = github.at(game.repository);
    const sha = branch('main');
    const main = resolveBranch(deps.sqlite, game.id, 'main');
    const id = stableId('build', new Date());
    const artifactPath = join(deps.config.gamesRoot, game.id, id);
    mkdirSync(join(artifactPath, 'design'), { recursive: true });
    writeFileSync(join(artifactPath, 'design/design.json'), text(sha, 'design/design.json'));
    writeFileSync(join(artifactPath, 'manifest.json'), json({ ...manifest(), controls }));
    writeFileSync(join(artifactPath, 'index.html'), '<h1>Harbour</h1>');
    writeFileSync(join(artifactPath, '.complete'), 'complete');
    const { releaseNotesJson } = classifiedBuild(sha);
    insert('builds', {
      ...{ id, game_id: game.id, branch_id: main.id, git_sha: sha, release_notes_json: releaseNotesJson },
      ...{ sdk_version: '1.0.0', save_schema_version: 1, achievement_catalog_hash: hash, status: 'tested' },
      ...{ artifact: 'present', artifact_path: artifactPath, created_at: new Date().toISOString() },
    });
    if (main.latestBuildId) {
      const body = { buildId: id, sessionId, token: await lease(game, 'main') };
      await ask(game.owner, 'POST', `${game.id}/branches/main/switch`, body);
    } else deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(id, main.id);
    return id;
  }

  const publish = async (game: Game) => {
    const body = { buildId: await build(game) };
    return ask<{ id: string; version: string }>(game.owner, 'POST', `${game.id}/publish`, body);
  };

  async function copy(original: Game, owner: TestUser, name: string): Promise<Game> {
    const { forkReleaseId } = await ask<{ forkReleaseId: string }>(owner, 'GET', `${original.id}/forks`);
    const body = { releaseId: forkReleaseId, visibility: 'private', name };
    const { game } = await ask<{ game: { id: string } }>(owner, 'POST', `${original.id}/fork`, body);
    return { id: game.id, repository: field('games', 'github_repo', game.id), owner };
  }
  return { register, list, build, publish, copy };
}

/** What a maker changes in the editor and in the code. */
function editActions({ apiUrl, github, background }: Machine, { ask, lease }: Requests) {
  const design = ({ id, owner }: Game, branch = 'main') => ask<Design>(owner, 'GET', `${id}/branches/${branch}/design`);

  async function setValue(game: Game, value: Value, to: number) {
    const { rev, buildId, doc } = await design(game);
    const patch = (number: unknown) => [{ op: 'replace', path: ['globals', value], value: number }];
    await ask(game.owner, 'POST', `${game.id}/branches/main/transactions`, {
      ...{ baseRev: rev, leaseToken: await lease(game, 'main'), sessionId, kind: 'manual', baseBuildId: buildId },
      ...{ label: `${value} ${to}`, commands: [{ op: 'set', control: value, targets: 'global', value: to }] },
      ...{ patches: patch(to), inverse: patch(doc.globals[value]) },
    });
  }

  const sceneOf = ({ id, owner }: Game) => ask<SceneHead>(owner, 'GET', `${id}/editor/scenes/${SCENE}`);
  const newScene = ({ id, owner }: Game) => ask(owner, 'POST', `${id}/editor/scenes`, { name: 'Pier' });
  async function setScene(game: Game, order: number) {
    const { rev, doc } = await sceneOf(game);
    const layers = { ...doc.layers, extra: { kind: 'objects', order } };
    const body = { baseRev: rev, doc: { ...doc, layers } };
    await ask(game.owner, 'POST', `${game.id}/editor/scenes/${SCENE}/revisions`, body);
    await background();
  }

  /** The game's files as the app hands them out. */
  async function source({ id, owner }: Game) {
    const response = await fetch(`${apiUrl}/api/v1/games/${id}/source`, { headers: asUser(owner.userId) });
    if (!response.ok) throw new Error(`source of ${id}: ${response.status} ${await response.text()}`);
    const tar = gunzipSync(Buffer.from(await response.arrayBuffer()));
    const contents = new Map<string, string>();
    for (let at = 0; tar[at];) {
      const name = tar.toString('utf8', at, at + 100).replace(/\0.*$/su, '');
      const size = Number.parseInt(tar.toString('utf8', at + 124, at + 136), 8);
      contents.set(name, tar.toString('utf8', at + 512, at + 512 + size));
      at += 512 * (1 + Math.ceil(size / 512));
    }
    const { commit, files } = JSON.parse(contents.get('source.json')!) as SourceManifest;
    const main = files.find(({ path }) => path === MAIN_JS);
    return { commit, files: files.map(({ path, sha }) => `${sha} ${path}`).sort(), code: contents.get(main!.sha) };
  }

  /** A change of code goes in as a pull request, which is merged at GitHub. */
  async function setCode(game: Game, content: string) {
    const { commit } = await source(game);
    const files = [{ path: MAIN_JS, content: Buffer.from(content).toString('base64') }];
    const body = { base: commit, title: 'Change a line', description: 'One line.', files };
    const { change } = await ask<{ change: number }>(game.owner, 'POST', `${game.id}/changes`, body);
    github.mergePull(game.repository, change);
    return ask<{ state: string }>(game.owner, 'GET', `${game.id}/changes/${change}`);
  }
  return { design, setValue, sceneOf, newScene, setScene, source, setCode };
}

/** Offers, from sending one to having it in main. */
function offerActions({ background }: Machine, { field, ask, lease }: Requests) {
  /** Where a version stands in git. */
  const refOf = (version: string) => field('branches', 'git_ref', version);

  /** What the maker is shown first, and what is sent then. */
  async function offer({ id, owner }: Game, title: string) {
    const shown = await ask<{ contents: OfferContents }>(owner, 'GET', `${id}/offerable/main`);
    const sent = await ask<Offer>(owner, 'POST', `${id}/offers`, { title });
    return { ...sent, shown: shown.contents, commit: field('fork_offers', 'offered_commit', sent.id) };
  }
  const waiting = async ({ id, owner }: Game) => (await ask<{ offers: Offer[] }>(owner, 'GET', `${id}/forks`)).offers;
  const take = async ({ id, owner }: Game, offerId: string) =>
    (await ask<{ plan: Plan }>(owner, 'POST', `${id}/offers/${offerId}/take`)).plan;

  const planAt = ({ id }: Game, { id: plan, targetBranchId }: Plan) =>
    `${id}/branches/${targetBranchId}/merges/${plan}`;
  const settle = (game: Game, plan: Plan, conflict: string, resolution: 'ours' | 'theirs') =>
    ask(game.owner, 'POST', `${planAt(game, plan)}/conflicts/${conflict}`, { resolution });
  async function land(game: Game, plan: Plan) {
    await ask(game.owner, 'POST', `${planAt(game, plan)}/preview`);
    const body = { sessionId, token: await lease(game, plan.targetBranchId) };
    await ask(game.owner, 'POST', `${planAt(game, plan)}/land`, body);
    await background();
    return ask<Plan>(game.owner, 'GET', planAt(game, plan));
  }
  const mergeIntoMain = ({ id, owner }: Game, version: string) =>
    ask<Plan>(owner, 'POST', `${id}/branches/main/merges`, { sourceBranchId: version });
  return { refOf, offer, waiting, take, settle, land, mergeIntoMain };
}

/** What a commit of a game's repository holds. */
function repositoryReaders({ github }: Machine) {
  /** A file of a commit as the repository has it; null when it isn't there. */
  const fileIn = (game: Game, ref: string, path: string): string | null => {
    try {
      return github.at(game.repository).text(ref, path);
    } catch {
      return null;
    }
  };
  const sceneIn = (game: Game, ref: string) => parsed<SceneHead>(fileIn(game, ref, SCENE_FILE));
  const valuesIn = (game: Game, ref: string) =>
    parsed<Design['doc']>(fileIn(game, ref, 'design/design.json'))?.globals ?? {};
  const codeIn = (game: Game, ref: string) => fileIn(game, ref, MAIN_JS);
  return { sceneIn, valuesIn, codeIn };
}

/** What the app sent for a commit, so that a commit with something else is the commit service's fault. Null for nothing. */
function sentByApp({ lastSent }: Machine) {
  const globals = (design: string | undefined) => parsed<Design['doc']>(design ?? null)?.globals ?? null;
  return {
    sentScene: ({ id }: Game) => {
      const files = lastSent(id, 'save_editor_files')?.files ?? [];
      return orderOf(parsed<SceneHead>(files.find(({ path }) => path === SCENE_FILE)?.content ?? null));
    },
    sentRelease: ({ id }: Game) => globals(lastSent(id, 'fold_design')?.files[0]?.content),
    sentOffer: (original: Game) => globals(lastSent(original.id, 'bring_offer')?.design),
  };
}

export function actionsOn(machine: Machine) {
  const asking = requests(machine);
  return {
    ...{ ...gameActions(machine, asking), ...editActions(machine, asking) },
    ...{ ...offerActions(machine, asking), ...repositoryReaders(machine), ...sentByApp(machine) },
  };
}
export type Actions = ReturnType<typeof actionsOn>;
