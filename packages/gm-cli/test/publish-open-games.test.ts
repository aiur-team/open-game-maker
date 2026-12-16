import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { BoundaryVerdict, boundaryProfileTerms, githubCheckoutRepository } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { RealBoundaryGate } from '../../../services/commit/src/publish-gate/gate.js';
import { contextWith } from '../../../services/commit/test/helpers.js';
import { committedGitTree, readGit } from '../../../services/commit/test/publish-gate/git-tree-fixture.js';
import { gm, tempDir } from './helpers.js';

// eslint-disable-next-line no-restricted-properties -- These settings only configure the private integration fixture.
const fixtureEnv = process.env;
const {
  OGM_OPEN_GAMES_CHECKOUT: gameCheckout,
  OGM_OPEN_GAMES_REF: ref = 'HEAD',
  GITHUB_ACTIONS: publicLogs,
} = fixtureEnv;
const baselineGames = ['blobs', 'goblin-cellar', 'house-of-loki', 'restorebound'];
// Exercise the technical profile false positive without importing account data into CI.
const fixtureProfile = { name: 'Browser Profile', email: 'profile@example.invalid', addedBy: null, qaEmail: null };

function localPolicy(checkout: string, games: string[]) {
  const repository = githubCheckoutRepository(readGit(checkout, 'remote', 'get-url', 'origin').toString().trim());
  if (!repository) throw new Error('Open Games checkout needs a GitHub origin');
  const home = tempDir('publish-open-games-');
  const envDir = join(home, 'env');
  mkdirSync(envDir);
  writeFileSync(join(envDir, 'api.env'), `OGM_INSTANCE_REPO=${repository}\n`);
  writeFileSync(join(envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${home}\n`);
  writeFileSync(join(home, 'blocklist.txt'), '');
  const db = new DatabaseSync(join(home, 'ogm.sqlite3'));
  try {
    db.exec(`
      CREATE TABLE games (slug TEXT, github_path TEXT, github_owner TEXT, github_repo TEXT, repo_visibility TEXT);
      CREATE TABLE user (name TEXT, email TEXT);
      CREATE TABLE allowed_users (email TEXT PRIMARY KEY, added_by TEXT);
      CREATE TABLE qa_users (email TEXT PRIMARY KEY);
    `);
    const insert = db.prepare("INSERT INTO games VALUES (?, ?, NULL, NULL, 'private')");
    for (const slug of games) insert.run(slug, `games/${slug}`);
    db.prepare('INSERT INTO user VALUES (?, ?)').run(fixtureProfile.name, fixtureProfile.email);
  } finally {
    db.close();
  }
  return { home, envDir };
}

function finding({ code, path, detail }: BoundaryVerdict['reasons'][number], redact: boolean): string {
  if (!redact) return `${code} ${JSON.stringify(path ?? '')} ${detail}`;
  // The game source is private and these CI logs are public. Include every reason without echoing source-derived text.
  const file = path ? ` file:${createHash('sha256').update(path).digest('hex').slice(0, 12)}` : '';
  const diagnostic =
    /^(?:(?:high-entropy string|token-like string|personal information \((?:profile term|email address|phone number|street address)\)) at line \d+|… and \d+ more)$/u.test(
      detail,
    )
      ? ` ${detail}`
      : '';
  return `${code}${file}${diagnostic}`;
}

function parseVerdict(stdout: string[]): BoundaryVerdict | undefined {
  if (stdout.length !== 1) return undefined;
  try {
    return BoundaryVerdict.safeParse(JSON.parse(stdout[0]!)).data;
  } catch {
    return undefined;
  }
}

function report(label: string, verdict: BoundaryVerdict | undefined, redact = publicLogs === 'true'): string[] {
  if (!verdict) return [`${label}: no verdict`];
  return [
    `${label}: ${verdict.allowed ? 'pass' : 'blocked'} (${verdict.reasons.length} reported findings)`,
    ...verdict.reasons.map((reason) => `  ${finding(reason, redact)}`),
  ];
}

it('reports all findings while redacting private paths and free-text details from CI logs', () => {
  const path = 'games/example/private-file.txt';
  const privateDetail = 'source-derived reason';
  const verdict: BoundaryVerdict = {
    allowed: false,
    reasons: [
      { code: 'secret', path, detail: 'high-entropy string at line 9' },
      { code: 'rights', path, detail: privateDetail },
    ],
  };
  const publicReport = report('example hosted', verdict, true);
  expect(publicReport).toEqual([
    'example hosted: blocked (2 reported findings)',
    expect.stringMatching(/^ {2}secret file:[0-9a-f]{12} high-entropy string at line 9$/u),
    expect.stringMatching(/^ {2}rights file:[0-9a-f]{12}$/u),
  ]);
  expect(report('example hosted', verdict, false).join('\n')).toContain(`${JSON.stringify(path)} ${privateDetail}`);
});

it.skipIf(!gameCheckout)(
  'allows every active Open Games game through the CLI and hosted publish gates',
  async () => {
    const checkout = gameCheckout!;
    const { sha, tree, request } = committedGitTree(checkout, ref, 'games/');
    const games = tree
      .flatMap(({ path }) => /^games\/([a-z0-9-]+)\/gm\.manifest\.json$/u.exec(path)?.[1] ?? [])
      // Dusk Helm is on hold and its media and asset-policy findings predate this privacy fix.
      .filter((slug) => slug !== 'dusk-helm');
    if (baselineGames.some((slug) => !games.includes(slug)))
      throw new Error('Open Games checkout is missing expected games');
    const { home, envDir } = localPolicy(checkout, games);
    const hosted = new RealBoundaryGate({
      app: contextWith(request).app,
      api: { activeRepositories: async () => [], piiTerms: async () => boundaryProfileTerms([fixtureProfile]) },
      blocklist: { load: async () => new Set() },
    });
    const results: string[] = [];
    let blocked = false;
    for (const slug of games) {
      const [localResult, hostedResult] = await Promise.allSettled([
        gm(
          ['publish', slug, '--check', '--json', '--sha', sha, '--checkout', checkout, '--repo-visibility', 'private'],
          {
            cwd: checkout,
            home,
            env: { OGM_DATA_DIR: home, OGM_ENV_DIR: envDir },
          },
        ),
        hosted.evaluate({
          kind: 'release',
          gameId: slug,
          repository: { owner: 'fixture', name: 'open-games', visibility: 'private' },
          sha,
          gamePath: `games/${slug}`,
        }),
      ]);
      const local = localResult.status === 'fulfilled' ? localResult.value : undefined;
      const cli = local ? parseVerdict(local.out) : undefined;
      const release = hostedResult.status === 'fulfilled' ? hostedResult.value : undefined;
      results.push(
        ...report(`${slug} CLI (exit ${local?.code ?? 'unknown'})`, cli),
        ...report(`${slug} hosted`, release),
      );
      blocked ||=
        local?.code !== 0 ||
        !cli?.allowed ||
        cli.reasons.length !== 0 ||
        !release?.allowed ||
        release.reasons.length !== 0;
    }
    const result = `Open Games ${sha}\n${results.join('\n')}`;
    if (blocked) throw new Error(result);
    console.info(result);
  },
  300_000,
);
