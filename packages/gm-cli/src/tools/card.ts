import { createHash } from 'node:crypto';

import { licenseFor } from '@ogm/asset-cards';
import { effectiveRights, validateCard, type AssetCard, type RightsBasis } from '@ogm/contracts';

import { TOOLS_COLLECTION, TOOLS_PACK, TOOLS_VERSION } from './constants.js';

export { TOOLS_COLLECTION, TOOLS_PACK, TOOLS_VERSION } from './constants.js';
const VOCAB = '2026-12-10';
const TOOL = 'gm-tools-add@0.1';

export type ToolSubkind = 'library' | 'shader' | 'generator' | 'editor' | 'ui-kit' | 'technique';
type ToolBlock = NonNullable<AssetCard['tool']>;

/** What `gm tools add` learns about a GitHub repo before writing the card. */
export type RepoFacts = {
  title?: string;
  description?: string;
  license?: string;
  stars?: number;
  pushed?: string;
  homepage?: string;
  readme?: string;
};

export type ToolInput = {
  url: string;
  slug: string;
  title: string;
  description: string;
  subkind: ToolSubkind;
  capabilities: string[];
  runtime: ToolBlock['runtime'];
  styles?: ToolBlock['styles'];
  packs?: string[];
  note?: string;
  demo?: string;
  npm?: string;
  call?: string;
  license?: string;
  confirmedBy?: string;
  stars?: number;
  pushed?: string;
  /** The snapshot written under the collection's extracted folder (README or link note). */
  source: { path: string; bytes: Buffer };
  /** Library-relative preview key, e.g. `tools/<slug>/preview.png`. */
  thumb?: string;
  now: Date;
};

/** `owner/repo` for a github.com repo URL, else undefined. */
export function githubRepo(url: string): { owner: string; repo: string } | undefined {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?(?:[#?].*)?$/.exec(url);
  return match ? { owner: match[1]!, repo: match[2]! } : undefined;
}

/** A card slug from the URL: the repo name for GitHub, else host and path. */
export function slugFor(url: string): string {
  const repo = githubRepo(url);
  const raw = repo ? repo.repo : url.replace(/^https?:\/\//, '').replace(/^www\./, '');
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  if (!slug) throw new Error(`no card slug in ${url}`);
  return slug;
}

/** Repo facts from the GitHub REST API (public, unauthenticated); a missing README is not an error. */
export async function githubFacts(url: string, fetchImpl: typeof fetch = fetch): Promise<RepoFacts | undefined> {
  const repo = githubRepo(url);
  if (!repo) return undefined;
  const base = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'ogm-gm-cli' };
  const response = await fetchImpl(base, { headers });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${repo.owner}/${repo.repo}`);
  const body = (await response.json()) as {
    name?: string;
    description?: string | null;
    stargazers_count?: number;
    pushed_at?: string;
    homepage?: string | null;
    license?: { spdx_id?: string | null } | null;
  };
  const readme = await fetchImpl(`${base}/readme`, { headers: { ...headers, accept: 'application/vnd.github.raw' } });
  const spdx = body.license?.spdx_id;
  return {
    ...(body.name ? { title: body.name } : {}),
    ...(body.description ? { description: body.description } : {}),
    ...(spdx && spdx !== 'NOASSERTION' ? { license: spdx } : {}),
    ...(typeof body.stargazers_count === 'number' ? { stars: body.stargazers_count } : {}),
    ...(body.pushed_at ? { pushed: body.pushed_at.slice(0, 10) } : {}),
    ...(body.homepage?.startsWith('https://') ? { homepage: body.homepage } : {}),
    ...(readme.ok ? { readme: await readme.text() } : {}),
  };
}

const sha256 = (bytes: Buffer): string => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

/**
 * Rights from the licence table, the same rules as packs: an unconfirmed or unknown licence leaves only the strict
 * default (vision-input, private), so the tool is findable with `--use all` but not offered for use.
 */
function rightsFor(input: ToolInput, date: string): { license: string; rights: NonNullable<AssetCard['rights']> } {
  const row = input.license ? licenseFor(input.license) : undefined;
  const strict: RightsBasis = {
    type: 'default',
    uses: ['vision-input'],
    audience: 'private',
    redistribution: 'none',
    attribution: null,
    set_by: { role: 'intake-code' },
    date,
    note: 'Strict default until a human confirms the licence.',
  };
  const basis: [RightsBasis, ...RightsBasis[]] =
    row && row.id !== 'NOASSERTION'
      ? [
          {
            type: 'license',
            license: row.id,
            ref: `${input.url.slice(0, 180)} ${row.ref}`.slice(0, 200),
            uses: [...row.ceiling.uses],
            audience: row.ceiling.audience,
            redistribution: row.ceiling.redistribution,
            attribution: row.ceiling.attribution,
            ...(row.ceiling.forbids ? { forbids: [...row.ceiling.forbids] } : {}),
            set_by: { role: 'intake-code' },
            ...(input.confirmedBy ? { confirmed_by: input.confirmedBy } : {}),
            date,
            note: row.note.slice(0, 300),
          },
          strict,
        ]
      : [strict];
  const effective = effectiveRights(basis);
  return {
    /* A licence with no table row is recorded as given; only the strict default applies until a row exists. */
    license: row?.id ?? input.license ?? 'NOASSERTION',
    rights: {
      uses: [...effective.uses].sort(),
      audience: effective.audience,
      redistribution: effective.redistribution,
      attribution: input.confirmedBy && row ? row.ceiling.attribution : null,
      processing: row && row.id !== 'NOASSERTION' ? row.processing : 'local-only',
      basis,
    },
  };
}

/** Plain search words from the capabilities, so `snow` reaches `weather.snow` in every search path. */
function keywords(capabilities: string[]): string[] {
  const words = capabilities
    .flatMap((capability) => capability.split(/[.]/))
    .filter((word) => word.length <= 40 && /^[a-z][a-z0-9-]*$/.test(word));
  return [...new Set(words)].slice(0, 12);
}

/** One validated tool card. Throws with the schema errors when the input cannot make a valid card. */
export function toolCard(input: ToolInput): AssetCard {
  const date = input.now.toISOString().slice(0, 10);
  const { license, rights } = rightsFor(input, date);
  const status: AssetCard['status'] = license === 'NOASSERTION' ? 'quarantined' : 'measured';
  const at = input.now.toISOString();
  const tool: ToolBlock = {
    url: input.url,
    ...(input.demo ? { demo: input.demo } : {}),
    capabilities: input.capabilities as ToolBlock['capabilities'],
    ...(input.styles?.length ? { styles: input.styles } : {}),
    ...(input.packs?.length ? { packs: input.packs } : {}),
    runtime: input.runtime,
    maturity: {
      ...(input.stars === undefined ? {} : { stars: input.stars }),
      ...(input.pushed ? { pushed: input.pushed } : {}),
      checked: date,
    },
    ...(input.npm || input.call
      ? { integration: { ...(input.npm ? { npm: input.npm } : {}), ...(input.call ? { call: input.call } : {}) } }
      : {}),
    ...(input.note ? { note: input.note } : {}),
    adopted: false,
  };
  const card: AssetCard = {
    schema: 'ogm.asset-card/1.2',
    vocab: VOCAB,
    id: `t1:${TOOLS_PACK}/${input.slug}@${TOOLS_VERSION}`,
    card_type: 'asset',
    status,
    title: input.title.slice(0, 120),
    kind: 'tool',
    subkind: input.subkind,
    collection: TOOLS_COLLECTION,
    license,
    rights,
    source: {
      files: [
        {
          path: input.source.path,
          sha256: sha256(input.source.bytes),
          bytes: input.source.bytes.length,
          format: input.source.path.split('.').pop()!.toLowerCase(),
          role: 'primary',
        },
      ],
      content_hash: sha256(input.source.bytes),
    },
    ...(input.thumb ? { previews: { thumb: input.thumb } } : {}),
    describe: {
      description: input.description.slice(0, 300),
      objects: ['tool'],
      roles: [],
      style_family: input.styles?.length === 1 ? input.styles[0] : 'any',
      keywords: keywords(input.capabilities),
    },
    tool,
    provenance: {
      '*': { by: 'code', tool: TOOL, at, input: 'repo metadata and README' },
      rights: { by: 'license', tool: TOOL, at },
    },
    updated: at,
  } as unknown as AssetCard;
  const result = validateCard(card);
  if (!result.ok) throw new Error(`tool card is invalid: ${result.errors.join('; ')}`);
  return card;
}

/** The collection card every tool card belongs to; it adds no limit beyond each card's own licence. */
export function toolsCollection(now: Date): AssetCard {
  const date = now.toISOString().slice(0, 10);
  const uses: RightsBasis['uses'] = ['in-game', 'placeholder', 'derive-layout', 'style-reference', 'vision-input'];
  const card = {
    schema: 'ogm.asset-card/1.2',
    vocab: VOCAB,
    id: TOOLS_COLLECTION,
    card_type: 'collection',
    status: 'measured',
    title: 'Tools and code libraries',
    license: 'LicenseRef-ogm-tools-per-card',
    rights: {
      uses,
      audience: 'public',
      redistribution: 'free',
      attribution: null,
      processing: 'local-only',
      basis: [
        {
          type: 'default',
          uses,
          audience: 'public',
          redistribution: 'free',
          attribution: null,
          set_by: { role: 'intake-code' },
          date,
          note: 'Each tool card carries its own licence and rights; the collection adds no limit.',
        },
      ],
    },
    describe: {
      description:
        'Code libraries, shaders, generators and techniques agents search before building something from scratch.',
      objects: ['tool'],
      roles: [],
      style_family: 'any',
    },
    collection_info: { vendor: 'ogm', version: TOOLS_VERSION, origin: 'agent-made', counts: {} },
    provenance: { '*': { by: 'code', tool: TOOL, at: now.toISOString() } },
  } as unknown as AssetCard;
  const result = validateCard(card);
  if (!result.ok) throw new Error(`tools collection card is invalid: ${result.errors.join('; ')}`);
  return card;
}
