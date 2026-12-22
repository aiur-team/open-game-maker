import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { licenseFor } from '@ogm/asset-cards';
import { loadIdIndex } from '@ogm/asset-cards/id-lookup';
import { creditForCard, rightsForCard } from '@ogm/asset-cards/lock-entry';
import {
  assetProvenanceReceiptSchema,
  canonicalJson,
  type AssetProvenanceReceipt,
  type AssetProvenanceRecord,
  type ProvenanceInput,
} from '@ogm/contracts';
import type { AssetMetadata, AssetsLock, LockEntry } from '@ogm/contracts/assets';
import type { AssetCredit } from '@ogm/contracts/credits';

import { UsageError, type GmContext } from '../../../command.js';
import { derivedCredit, derivedLicense } from '../../../license-metadata.js';
import { intersectLockRights } from '../../../rules.js';

const FIX = 'gm assets register <path> --receipt <receipt.json>';

type Verified = {
  input: ProvenanceInput;
  license: string;
  rights: LockEntry['rights'];
  credit: AssetCredit;
  generation?: NonNullable<AssetMetadata['generation']>;
};

/** What a receipt projects onto the lock entry. */
export type ReceiptProjection = Pick<LockEntry, 'license' | 'rights' | 'credit' | 'derived_from' | 'meta'> & {
  provenance: AssetProvenanceRecord;
};

export async function readReceipt(cwd: string, file: string): Promise<AssetProvenanceReceipt> {
  let input: unknown;
  try {
    input = JSON.parse(await readFile(resolve(cwd, file), 'utf8')) as unknown;
  } catch (error) {
    throw new UsageError(`cannot read receipt ${file}: ${error instanceof Error ? error.message : 'unreadable'}`, FIX);
  }
  const parsed = assetProvenanceReceiptSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new UsageError(`receipt ${file} is invalid at ${issue.path.join('.') || '(root)'}: ${issue.message}`, FIX);
  }
  return parsed.data;
}

export function receiptDigest(receipt: AssetProvenanceReceipt): string {
  return createHash('sha256').update(canonicalJson(receipt)).digest('hex');
}

/** A path, pin or byte mismatch is a false claim, so it fails before anything is written. */
export function checkOutput(receipt: AssetProvenanceReceipt, path: string, sha256: string): void {
  if (receipt.output.path !== undefined && receipt.output.path !== path) {
    throw new UsageError(`receipt output path ${receipt.output.path} does not match ${path}`, FIX);
  }
  if (receipt.output.sha256 !== sha256) {
    throw new UsageError(`receipt output sha256 does not match the bytes of ${path}`, FIX);
  }
}

function pinMismatch(input: ProvenanceInput, expected: string | undefined): void {
  /* An unpinned input with no named member is a gap (missing pin), not a false claim. */
  if (input.pin === undefined && input.member === undefined) return;
  if (expected === undefined) {
    throw new UsageError(`${input.id} has no file ${input.member ?? '(primary)'}`, `gm assets why ${input.id}`);
  }
  if (input.pin !== undefined && input.pin !== expected) {
    throw new UsageError(
      `${input.id} pin does not match ${input.member ?? 'its primary file'}`,
      `gm assets why ${input.id}`,
    );
  }
}

function lockInput(input: ProvenanceInput, lock: AssetsLock, gaps: string[]): Verified | undefined {
  const entry = lock.assets.find((candidate) => candidate.id === input.id);
  if (entry === undefined) return void gaps.push(`${input.id} is not in this game's lock`);
  const files = [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])];
  pinMismatch(input, files.find((file) => file.path === (input.member ?? entry.path))?.sha256);
  if (entry.provenance?.status === 'unresolved' || entry.license === 'NOASSERTION' || entry.credit === undefined) {
    return void gaps.push(`${input.id} has unresolved rights`);
  }
  const generation = entry.meta?.generation;
  return {
    input,
    license: entry.license,
    rights: entry.rights,
    credit: entry.credit,
    ...(generation ? { generation } : {}),
  };
}

async function cardInputs(ctx: GmContext, inputs: ProvenanceInput[], gaps: string[]): Promise<Verified[]> {
  if (inputs.length === 0) return [];
  if (ctx.assetsRoot === null) {
    gaps.push('the asset library is unavailable, so card inputs cannot be verified');
    return [];
  }
  const root = ctx.assetsRoot;
  const index = await loadIdIndex(root, [...new Set(inputs.map((input) => input.id))]);
  const verified: Verified[] = [];
  for (const input of inputs) {
    const card = index.cards.find((candidate) => candidate.id === input.id);
    const collection = card?.collection === undefined ? undefined : index.collections[card.collection];
    if (!card || !collection || card.status === 'quarantined' || card.status === 'rejected') {
      gaps.push(`${input.id} is not a usable card in the asset library`);
      continue;
    }
    const files = card.source?.files ?? [];
    const file =
      input.member === undefined
        ? (files.find((item) => item.role === 'primary') ?? files[0])
        : files.find((item) => item.path === input.member);
    pinMismatch(input, file?.sha256.replace(/^sha256:/, ''));
    const credit = await creditForCard(root, card, collection);
    if (credit.credit === undefined) {
      gaps.push(`${input.id} ${credit.detail ?? 'has no credit metadata'}`);
      continue;
    }
    verified.push({
      input,
      license: card.resolved.license,
      rights: rightsForCard(card, index.collections),
      credit: credit.credit,
      ...(card.generation ? { generation: card.generation } : {}),
    });
  }
  return verified;
}

async function verifyInputs(ctx: GmContext, receipt: AssetProvenanceReceipt, lock: AssetsLock, output: string) {
  if (receipt.inputs.some((input) => input.id === output)) {
    throw new UsageError(
      `${output} cannot be an input to itself`,
      'register the revision under a new path, or list its previous version as a reference',
    );
  }
  const gaps = receipt.lineage === 'unresolved' ? ['the producer reported unrecorded material inputs'] : [];
  const derived = receipt.kind === 'derivative' || receipt.kind === 'composition';
  if (derived && !receipt.inputs.some((input) => input.role === 'contributing')) {
    gaps.push(`a ${receipt.kind} receipt lists no contributing input`);
  }
  const fromLock = receipt.inputs.filter((input) => input.id.startsWith('t3:'));
  const verified = [
    ...fromLock.flatMap((input) => lockInput(input, lock, gaps) ?? []),
    ...(await cardInputs(
      ctx,
      receipt.inputs.filter((input) => !input.id.startsWith('t3:')),
      gaps,
    )),
  ];
  for (const input of receipt.inputs) {
    if (input.role === 'contributing' && input.pin === undefined) gaps.push(`${input.id} has no pin`);
  }
  for (const source of verified) {
    if (source.input.role === 'reference' && !source.rights.uses.includes('style-reference')) {
      gaps.push(`${source.input.id} rights do not allow style-reference`);
    }
  }
  return { gaps, contributing: verified.filter((source) => source.input.role === 'contributing') };
}

function declaredLicense(receipt: AssetProvenanceReceipt, flag: string | undefined): string | undefined {
  if (flag !== undefined && receipt.license !== undefined && flag !== receipt.license) {
    throw new UsageError(`--license ${flag} conflicts with the receipt licence ${receipt.license}`, FIX);
  }
  const declared = flag ?? receipt.license;
  if (declared === undefined) return undefined;
  const row = licenseFor(declared);
  if (row === undefined || row.id === 'NOASSERTION') {
    throw new UsageError(`unsupported licence ${declared}`, 'use a licence id from the asset licence registry');
  }
  return row.id;
}

function aiMeta(receipt: AssetProvenanceReceipt, sources: Verified[]): Pick<LockEntry, 'meta'> {
  if (receipt.ai_generated) return { meta: { generation: { method: 'ai', tool: receipt.producer.name } } };
  const inherited = sources.find((source) => source.generation !== undefined)?.generation;
  return inherited ? { meta: { generation: inherited } } : {};
}

/** Project a verified receipt onto lock licence, rights, credit, lineage and AI metadata. */
export async function projectReceipt(
  ctx: GmContext,
  receipt: AssetProvenanceReceipt,
  options: { game: string; id: string; lock: AssetsLock; license?: string },
): Promise<ReceiptProjection> {
  const declared = declaredLicense(receipt, options.license);
  const { gaps, contributing } = await verifyInputs(ctx, receipt, options.lock, options.id);
  const sourceIds = [...new Set(contributing.map((source) => source.input.id))];
  const lineage = sourceIds.length > 0 ? { derived_from: sourceIds } : {};
  const sourceRights = intersectLockRights(contributing.map((source) => source.rights));
  const record = (license_source: AssetProvenanceRecord['license_source']): AssetProvenanceRecord => ({
    receipt,
    digest: receiptDigest(receipt),
    license_source,
    status: gaps.length > 0 ? 'unresolved' : 'asserted',
    ...(gaps.length > 0 ? { gaps } : {}),
  });

  if (gaps.length > 0) {
    const derived = derivedCredit(
      options.game,
      contributing.map((source) => source.credit),
    );
    return {
      license: 'NOASSERTION',
      /* Draft intake only: placeholder use in a private game until the evidence is complete. */
      rights: {
        uses: ['placeholder'],
        audience: 'private',
        redistribution: 'none',
        attribution: contributing.length > 0 ? sourceRights.attribution : null,
      },
      credit: {
        ...derived,
        pack: `${derived.pack}:unresolved`,
        title: 'Provenance under review',
        licenseSource: 'unresolved provenance',
      },
      ...lineage,
      ...aiMeta(receipt, contributing),
      provenance: record('unresolved'),
    };
  }

  if (contributing.length > 0) {
    const inherited = derivedLicense(contributing.map((source) => source.license));
    if (declared !== undefined && declared !== inherited) {
      throw new UsageError(`licence ${declared} conflicts with the inherited source licence ${inherited}`, FIX);
    }
    if (sourceRights.redistribution === 'none') {
      throw new UsageError('derived source rights prohibit redistribution', `gm assets why ${sourceIds[0]}`);
    }
    return {
      license: inherited,
      rights: sourceRights,
      credit: derivedCredit(
        options.game,
        contributing.map((source) => source.credit),
      ),
      ...lineage,
      ...aiMeta(receipt, contributing),
      provenance: record('inherited'),
    };
  }

  const license = declared ?? 'MIT';
  const ceiling = licenseFor(license)!.ceiling;
  return {
    license,
    /* A receipt is an assertion: delivery stays private until a trusted grant clears the declaration. */
    rights: {
      uses: [...ceiling.uses],
      audience: 'private',
      redistribution: ceiling.redistribution,
      attribution: ceiling.attribution,
    },
    credit: {
      pack: `${options.game}:made:${license}`,
      title: 'Made for this game',
      licenseSource: 'created for this game',
      attribution: ceiling.attribution ?? 'none required',
      source: { label: 'agent-made' },
    },
    ...aiMeta(receipt, []),
    provenance: record(declared === undefined ? 'default' : 'explicit'),
  };
}
