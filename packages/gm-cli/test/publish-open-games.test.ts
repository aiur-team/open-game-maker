import { createHash } from 'node:crypto';
import {
  assetsLockSchema,
  BoundaryVerdict,
  boundaryProfileTerms,
  codeCreditsSchema,
  creditRows,
  creditsFromLock,
  githubCheckoutRepository,
  type CreditPack,
} from '@ogm/contracts';
import { expect, it } from 'vitest';

import { RealBoundaryGate } from '../../../services/commit/src/publish-gate/gate.js';
import { contextWith } from '../../../services/commit/test/helpers.js';
import { committedGitTree, readGit } from '../../../services/commit/test/publish-gate/git-tree-fixture.js';
import { legacyPublishRightsIssue } from '../src/legacy-publish-rights.js';
import { committedSourceVerdict } from './publish-open-games-fixture.js';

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

// Core CI has no host asset library; the merge host decides these when it verifies staging.
const hostLibraryReasons = [
  /^(?:host )?asset library verification is unavailable$/u,
  /^asset inventory manifest is missing$/u,
  /: source rights cannot be verified for t[12]:/u,
  /: (?:the asset library cannot verify|.* has an ingredient the asset library cannot verify)/u,
  /: rights grants are unavailable on this host/u,
];

function hostIndependent(verdict: BoundaryVerdict): BoundaryVerdict {
  const reasons = verdict.reasons.filter(
    ({ code, detail }) => code !== 'rights' || !hostLibraryReasons.some((pattern) => pattern.test(detail)),
  );
  return { allowed: reasons.length === 0, reasons };
}

function rightsDiagnostic(detail: string): string {
  if (detail === 'asset inventory manifest is missing') return 'inventory missing';
  if (detail.startsWith('asset inventory manifest is invalid')) return 'inventory invalid';
  if (detail === 'asset inventory mismatch with the host library') return 'inventory mismatch';
  if (detail.includes('library verification is unavailable')) return 'library verification unavailable';
  if (detail.includes('source rights cannot be verified')) return 'derivative source rights unverified';
  if (detail.includes('library asset') && detail.includes('referenc')) return 'vendored library asset';
  return '';
}

function finding({ code, path, detail }: BoundaryVerdict['reasons'][number], redact: boolean): string {
  if (!redact) return `${code} ${JSON.stringify(path ?? '')} ${detail}`;
  // The game source is private and these CI logs are public. Include every reason without echoing source-derived text.
  const file = path ? ` file:${createHash('sha256').update(path).digest('hex').slice(0, 12)}` : '';
  const rights = code === 'rights' ? rightsDiagnostic(detail) : '';
  const diagnostic =
    /^(?:(?:high-entropy string|token-like string|personal information \((?:profile term|email address|phone number|street address)\)) at line \d+|… and \d+ more)$/u.test(
      detail,
    )
      ? ` ${detail}`
      : rights
        ? ` ${rights}`
        : '';
  return `${code}${file}${diagnostic}`;
}

function report(
  label: string,
  verdict: BoundaryVerdict | undefined,
  redact = publicLogs === 'true',
  legacyIssue?: string,
): string[] {
  if (!verdict) return [`${label}: no verdict`];
  return [
    `${label}: ${verdict.allowed ? 'pass' : 'blocked'} (${verdict.reasons.length} reported findings)${
      legacyIssue ? `; legacy rights allowed in CI only, publishing remains blocked: ${legacyIssue}` : ''
    }`,
    ...verdict.reasons.map((reason) => `  ${finding(reason, redact)}`),
  ];
}

function compatibilityBlocked(
  repository: string,
  slug: string,
  localCode: number | undefined,
  cli: BoundaryVerdict | undefined,
  release: BoundaryVerdict | undefined,
): boolean {
  const cliLegacy = cli && legacyPublishRightsIssue(repository, slug, `games/${slug}`, cli);
  const releaseLegacy = release && legacyPublishRightsIssue(repository, slug, `games/${slug}`, release);
  return (
    !cli ||
    !((localCode === 0 && cli.allowed) || (localCode === 1 && cliLegacy)) ||
    !((cli.allowed && cli.reasons.length === 0) || cliLegacy) ||
    !release ||
    !((release.allowed && release.reasons.length === 0) || releaseLegacy)
  );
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
  const legacyReport = report(
    'blobs hosted',
    { allowed: false, reasons: [{ code: 'rights', path, detail: privateDetail }] },
    true,
    'https://github.com/its-everdred/open-games/issues/1961',
  );
  expect(legacyReport[0]).toContain(
    'publishing remains blocked: https://github.com/its-everdred/open-games/issues/1961',
  );
  expect(legacyReport[1]).toMatch(/^ {2}rights file:[0-9a-f]{12}$/u);
  const categories = report(
    'blobs hosted',
    {
      allowed: false,
      reasons: [
        { code: 'rights', path, detail: 'asset inventory manifest is missing' },
        { code: 'rights', path, detail: 't3:private/asset: source rights cannot be verified for private-source' },
        { code: 'rights', path, detail: 'library assets must be referenced, not vendored' },
      ],
    },
    true,
  ).join('\n');
  expect(categories).toContain('inventory missing');
  expect(categories).toContain('derivative source rights unverified');
  expect(categories).toContain('vendored library asset');
  expect(categories).not.toContain('private-source');
  expect(categories).not.toContain(path);
});

it('drops only host-library rights findings from the CI release verdict', () => {
  const id = 't3:game/design/ui/assets/coin';
  const hostOnly: BoundaryVerdict['reasons'] = [
    { code: 'rights', path: 'assets.inventory.json', detail: 'asset inventory manifest is missing' },
    { code: 'rights', path: 'design/ui/assets/coin.png', detail: 'asset library verification is unavailable' },
    { code: 'rights', path: 'assets.inventory.json', detail: 'host asset library verification is unavailable' },
    { code: 'rights', detail: `${id}: source rights cannot be verified for t1:pack/coin@2.0` },
    { code: 'rights', detail: `${id}: the asset library cannot verify t1:pack/coin@2.0. Try: re-register` },
    { code: 'rights', detail: `${id}: ${id} has an ingredient the asset library cannot verify: t1:pack/base@1.0` },
    { code: 'rights', detail: `${id}: rights grants are unavailable on this host. Try: ask a reviewer` },
  ];
  expect(hostIndependent({ allowed: false, reasons: hostOnly })).toEqual({ allowed: true, reasons: [] });
  const kept: BoundaryVerdict['reasons'] = [
    { code: 'rights', detail: `${id}: source rights cannot be verified for t3:game/unknown` },
    { code: 'rights', path: 'design/ui/assets/coin.png', detail: 'library assets must be referenced, not vendored' },
    { code: 'rights', path: 'assets.inventory.json', detail: 'asset inventory mismatch with the host library' },
    { code: 'secret', path: 'src/a.ts', detail: 'asset library verification is unavailable' },
  ];
  expect(hostIndependent({ allowed: false, reasons: [...hostOnly, ...kept] })).toEqual({
    allowed: false,
    reasons: kept,
  });
});

it('only exempts named games from rights-only CI findings', () => {
  const rights: BoundaryVerdict = { allowed: false, reasons: [{ code: 'rights', detail: 'inventory missing' }] };
  const mixed: BoundaryVerdict = {
    allowed: false,
    reasons: [...rights.reasons, { code: 'secret', detail: 'secret found' }],
  };
  for (const slug of ['blobs', 'restorebound']) {
    expect(compatibilityBlocked('its-everdred/open-games', slug, 0, rights, rights)).toBe(true);
    expect(compatibilityBlocked('its-everdred/open-games', slug, 1, rights, rights)).toBe(false);
    expect(compatibilityBlocked('its-everdred/open-games', slug, 0, mixed, mixed)).toBe(true);
    expect(compatibilityBlocked('other/games', slug, 0, rights, rights)).toBe(true);
  }
  expect(compatibilityBlocked('its-everdred/open-games', 'other', 0, rights, rights)).toBe(true);
  expect(compatibilityBlocked('its-everdred/open-games', 'blobs', 0, rights, undefined)).toBe(true);
});

it.skipIf(!gameCheckout)(
  'checks host-independent source rules for active Open Games games and reports legacy rights exceptions',
  async () => {
    const checkout = gameCheckout!;
    const { sha, tree, request } = committedGitTree(checkout, ref, 'games/');
    const games = tree
      .flatMap(({ path }) => /^games\/([a-z0-9-]+)\/gm\.manifest\.json$/u.exec(path)?.[1] ?? [])
      // Dusk Helm is on hold and its media and asset-policy findings predate this privacy fix.
      .filter((slug) => slug !== 'dusk-helm');
    if (baselineGames.some((slug) => !games.includes(slug)))
      throw new Error('Open Games checkout is missing expected games');
    const repository = githubCheckoutRepository(readGit(checkout, 'remote', 'get-url', 'origin').toString().trim());
    if (!repository) throw new Error('Open Games checkout needs a GitHub origin');
    const hosted = new RealBoundaryGate({
      app: contextWith(request).app,
      api: { activeRepositories: async () => [], piiTerms: async () => boundaryProfileTerms([fixtureProfile]) },
      blocklist: { load: async () => new Set() },
    });
    const results: string[] = [];
    let blocked = false;
    for (const slug of games) {
      const [localResult, hostedResult] = await Promise.allSettled([
        committedSourceVerdict(checkout, slug, tree),
        hosted.evaluate({
          kind: 'release',
          gameId: slug,
          repository: { owner: 'fixture', name: 'open-games', visibility: 'private' },
          sha,
          gamePath: `games/${slug}`,
        }),
      ]);
      const cli = localResult.status === 'fulfilled' ? localResult.value : undefined;
      const release = hostedResult.status === 'fulfilled' ? hostedResult.value : undefined;
      const hostIndependentRelease = release && hostIndependent(release);
      const cliLegacy = cli && legacyPublishRightsIssue(repository, slug, `games/${slug}`, cli);
      const releaseLegacy =
        hostIndependentRelease && legacyPublishRightsIssue(repository, slug, `games/${slug}`, hostIndependentRelease);
      results.push(
        ...report(`${slug} CLI source`, cli, undefined, cliLegacy),
        ...report(`${slug} hosted`, release, undefined, releaseLegacy),
        `${slug} hosted without host-library findings: ${
          hostIndependentRelease ? `${hostIndependentRelease.reasons.length} findings` : 'no verdict'
        }`,
      );
      blocked ||= compatibilityBlocked(
        repository,
        slug,
        cli ? (cli.allowed ? 0 : 1) : undefined,
        cli,
        hostIndependentRelease,
      );
    }
    const result = `Open Games ${sha}\nHost asset stores are unavailable in core CI; the merge host verifies staging.\n${results.join('\n')}`;
    if (blocked) throw new Error(result);
    console.info(result);
  },
  300_000,
);

/** What the credits page loses from these packs: public licences with their makers, and internal codes it shows. */
function creditFaults(packs: readonly CreditPack[]) {
  const rows = creditRows(packs);
  const owed = (pack: CreditPack) => `${pack.license}\n${pack.attribution}`;
  const isPublic = (license: string) => license.split(/ (?:AND|OR) /).some((id) => !/^\(*LicenseRef-/.test(id));
  const licensed = new Set(rows.filter(({ license }) => license).map(({ pack }) => pack));
  const shown = new Set(packs.filter(({ pack }) => licensed.has(pack)).map(owed));
  return {
    lost: packs.filter((pack) => isPublic(pack.license) && !shown.has(owed(pack))).length,
    codes: rows.filter((row) => JSON.stringify(row).includes('LicenseRef-')).length,
  };
}

// The credits page leaves out our own licence codes and a changed pack beside its original (#3833). Neither may cost a
// maker the credit a public licence asks for, so this reads the locks the games really ship.
it.skipIf(!gameCheckout)('names every public licence and its maker on the credits page of each Open Games game', () => {
  const checkout = gameCheckout!;
  const { tree } = committedGitTree(checkout, ref, 'games/');
  const read = (path: string): unknown => {
    const file = tree.find((entry) => entry.path === path);
    return file && JSON.parse(readGit(checkout, 'cat-file', 'blob', file.sha!).toString());
  };
  const games = tree.flatMap(({ path }) => /^games\/([a-z0-9-]+)\/assets\.lock\.json$/u.exec(path)?.[1] ?? []);
  if (baselineGames.some((slug) => !games.includes(slug))) throw new Error('Open Games checkout is missing locks');
  // The locks are private and CI logs are public: report slugs and counts, and no error text from a lock.
  const results = games.map((slug) => {
    try {
      const code = codeCreditsSchema.parse(read(`games/${slug}/code-credits.json`) ?? []);
      const { packs } = creditsFromLock(assetsLockSchema.parse(read(`games/${slug}/assets.lock.json`)), code);
      const { lost, codes } = creditFaults(packs);
      return { ok: lost + codes === 0, line: `${slug}: ${lost} public licences lost, ${codes} codes shown` };
    } catch {
      return { ok: false, line: `${slug}: credits unreadable` };
    }
  });
  const result = `Open Games credits\n${results.map(({ line }) => line).join('\n')}`;
  if (results.some(({ ok }) => !ok)) throw new Error(result);
  console.info(result);
});
