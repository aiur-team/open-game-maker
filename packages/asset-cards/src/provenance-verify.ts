import { createHash } from 'node:crypto';

import { canonicalJson, type AssetProvenanceReceipt, type LockEntry, type ProvenanceInput } from '@ogm/contracts';

import { licenseFor } from './licenses.js';
import type { ProvenanceGrant, ProvenanceOperation } from './provenance-grants.js';
import type { PinnedSource } from './provenance-sources.js';

export type ProvenanceFinding = { id: string; path: string; detail: string; fix: string };
export type ProvenanceAudience = 'private' | 'public';

export type ProvenanceCheck = {
  /** The game folder the check runs for; grants bind to it. Undefined when the caller cannot establish it. */
  game: string | undefined;
  entries: readonly LockEntry[];
  /** Card sources resolved from the host library (`verifiedProvenanceSources`). */
  sources: ReadonlyMap<string, PinnedSource>;
  /** The game's trusted grants; undefined when the host could not read them. */
  grants: readonly ProvenanceGrant[] | undefined;
  operation: ProvenanceOperation;
  audience: ProvenanceAudience;
};

/** The image-mock broker: its approved exception lets a `style-reference` input leave the host without `vision-input`. */
export const BROKER_PRODUCER = 'mock-broker';
const MAX_DEPTH = 32;
const REGISTER_FIX = 'gm assets register <path> --receipt <receipt.json>';

export function provenanceRecordDigest(receipt: AssetProvenanceReceipt): string {
  return createHash('sha256').update(canonicalJson(receipt)).digest('hex');
}

/** Entries whose lock record a check must verify: every entry carrying a provenance record. */
export function provenanceEntries(entries: readonly LockEntry[]): LockEntry[] {
  return entries.filter((entry) => entry.provenance !== undefined);
}

/** Every card id the receipts in a lock name, for resolving them from the host library. */
export function provenanceSourceIds(entries: readonly LockEntry[]): string[] {
  return [
    ...new Set(entries.flatMap((entry) => (entry.provenance?.receipt.inputs ?? []).map((input) => input.id))),
  ].filter((id) => /^t[12]:/.test(id));
}

function noDerivatives(license: string): boolean {
  return /(?:^|-)ND(?:-|$)/.test(license);
}

function credited(claim: string | null, required: string): boolean {
  return claim !== null && claim.split('; ').includes(required);
}

type Rights = LockEntry['rights'];
type Resolved = { id: string; license: string; rights: Rights };

/** Rights checks for one resolved input, for the requested operation and audience. */
function inputFailures(
  check: ProvenanceCheck,
  entry: LockEntry,
  receipt: AssetProvenanceReceipt,
  input: ProvenanceInput,
  source: Resolved,
): string[] {
  const { rights } = source;
  const fails: string[] = [];
  if (input.role === 'reference') {
    if (!rights.uses.includes('style-reference')) fails.push(`${source.id} rights do not allow style-reference`);
    if (receipt.ai_generated && receipt.producer.name !== BROKER_PRODUCER) {
      if (!rights.uses.includes('vision-input')) {
        fails.push(`${source.id} rights do not allow vision-input on the ${receipt.producer.name} route`);
      }
      /* A route that names no provider cannot show it stayed local. */
      const provider = receipt.model?.provider;
      if (provider !== 'local' && licenseFor(source.license)?.processing !== 'any') {
        fails.push(`${source.id} may only be processed locally, not by ${provider ?? 'an unnamed provider'}`);
      }
    }
    return fails;
  }
  if (!rights.uses.includes('in-game')) fails.push(`${source.id} rights do not allow in-game use`);
  return [...fails, ...materialFailures(check, entry, source)];
}

/** Restrictions that follow a source's material into every derivative: its ancestors' as well as its own. */
function materialFailures(check: ProvenanceCheck, entry: LockEntry, source: Resolved): string[] {
  const { rights } = source;
  const fails: string[] = [];
  if (noDerivatives(source.license)) fails.push(`source rights prohibit derivatives of ${source.id}`);
  if (check.audience === 'public' && rights.audience === 'private') {
    fails.push(`${source.id} is limited to a private audience`);
  }
  /* Exporting or cataloguing hands out the raw file, so material that may not be redistributed stays in its build. */
  if (check.operation !== 'embed' && rights.redistribution === 'none') {
    const verb = check.operation === 'export' ? 'exported' : 'catalogued for reuse';
    fails.push(`${source.id} rights prohibit redistribution, so it cannot be ${verb}`);
  }
  if (rights.attribution !== null && !credited(entry.rights.attribution, rights.attribution)) {
    fails.push(`drops the credit ${source.id} requires`);
  }
  return fails;
}

function pinFailure(input: ProvenanceInput, files: ReadonlyArray<{ path: string; sha256: string }>, primary?: string) {
  const path = input.member ?? primary;
  const file = files.find((candidate) => candidate.path === path);
  if (file === undefined) return `${input.id} has no file ${input.member ?? '(primary)'}`;
  if (input.pin !== undefined && input.pin !== file.sha256) {
    return `${input.id} pin is stale: ${input.member ?? 'its primary file'} has changed`;
  }
  if (input.pin === undefined) return `${input.id} has no pin`;
  return undefined;
}

/**
 * A card source and all its recorded ancestors must resolve in the library; anything else is a hidden ingredient.
 * Returns the failure, or every ancestor id so their restrictions can be checked too.
 */
function cardLineage(sources: ReadonlyMap<string, PinnedSource>, id: string): string | string[] {
  const ancestors = new Set<string>();
  const visit = (current: string, active: ReadonlySet<string>): string | undefined => {
    if (active.has(current)) return `cyclic provenance at ${current}`;
    if (active.size > MAX_DEPTH) return `lineage of ${id} is deeper than ${MAX_DEPTH}`;
    const source = sources.get(current);
    if (source === undefined) {
      return current === id
        ? `the asset library cannot verify ${id}`
        : `${id} has an ingredient the asset library cannot verify: ${current}`;
    }
    if (current !== id) ancestors.add(current);
    const next = new Set(active).add(current);
    for (const ancestor of source.derived_from ?? []) {
      const failure = visit(ancestor, next);
      if (failure) return failure;
    }
    return undefined;
  };
  return visit(id, new Set()) ?? [...ancestors];
}

function grantFailure(check: ProvenanceCheck, entry: LockEntry, digest: string): string | undefined {
  if (check.game === undefined) return 'the game is unknown, so no rights grant can apply';
  if (check.grants === undefined) return 'rights grants are unavailable on this host';
  const own = check.grants.filter((grant) => grant.asset === entry.id);
  const covers = (grant: ProvenanceGrant) => grant.audience === 'public' || check.audience === 'private';
  if (
    own.some(
      (grant) =>
        grant.game === check.game &&
        grant.output_sha256 === entry.sha256 &&
        grant.record_digest === digest &&
        grant.operations.includes(check.operation) &&
        covers(grant),
    )
  ) {
    return undefined;
  }
  if (own.length === 0) return `no rights grant covers ${entry.id}`;
  if (own.every((grant) => grant.game !== check.game)) return `the rights grant was issued for another game`;
  const here = own.filter((grant) => grant.game === check.game);
  if (here.every((grant) => grant.output_sha256 !== entry.sha256)) return 'the rights grant names other file bytes';
  if (here.every((grant) => grant.record_digest !== digest)) return 'the rights grant names another provenance record';
  if (here.every((grant) => !grant.operations.includes(check.operation))) {
    return `the rights grant does not cover ${check.operation}`;
  }
  return `the rights grant covers a private audience, not ${check.audience}`;
}

function recordFailures(entry: LockEntry, digest: string): string[] {
  const record = entry.provenance!;
  const { receipt } = record;
  const fails: string[] = [];
  if (record.digest !== digest) {
    fails.push(`provenance record digest ${record.digest} does not match its receipt (${digest})`);
  }
  if (receipt.output.sha256 !== entry.sha256) fails.push('the receipt output sha256 does not match the locked file');
  if (receipt.output.path !== undefined && receipt.output.path !== entry.path) {
    fails.push(`the receipt output path ${receipt.output.path} does not match ${entry.path}`);
  }
  if (record.status === 'unresolved' || receipt.lineage === 'unresolved') {
    fails.push(`provenance is unresolved${record.gaps?.length ? `: ${record.gaps.join('; ')}` : ''}`);
  }
  const contributing = new Set(receipt.inputs.filter((input) => input.role === 'contributing').map(({ id }) => id));
  if ((receipt.kind === 'derivative' || receipt.kind === 'composition') && contributing.size === 0) {
    fails.push(`a ${receipt.kind} receipt lists no contributing input`);
  }
  for (const id of entry.derived_from ?? []) {
    if (!contributing.has(id)) fails.push(`the lock lists ingredient ${id} that the receipt does not record`);
  }
  return fails;
}

/**
 * Verify every lock entry that carries a provenance record (#3215): the record digest, output bytes, each input's
 * pin, rights and lineage, and a trusted grant for this game, asset, bytes, record, operation and audience. Entries
 * without a record keep their existing checks. Unknown, stale or cyclic lineage fails closed.
 */
export function verifyProvenance(check: ProvenanceCheck): ProvenanceFinding[] {
  const byId = new Map(check.entries.map((entry) => [entry.id, entry]));
  const findings: ProvenanceFinding[] = [];
  const results = new Map<string, boolean>();
  const active = new Set<string>();

  const verifyEntry = (entry: LockEntry): boolean => {
    const known = results.get(entry.id);
    if (known !== undefined) return known;
    active.add(entry.id);
    const fails: string[] = [];
    const record = entry.provenance;
    if (record === undefined) fails.push('has no provenance record, so its rights cannot be verified');
    else {
      const digest = provenanceRecordDigest(record.receipt);
      fails.push(...recordFailures(entry, digest));
      for (const input of record.receipt.inputs) fails.push(...verifyInput(entry, record.receipt, input));
      const grant = grantFailure(check, entry, digest);
      if (grant) fails.push(grant);
    }
    active.delete(entry.id);
    const fix = record === undefined ? REGISTER_FIX : fixFor(check);
    for (const detail of fails) findings.push({ id: entry.id, path: entry.path, detail, fix });
    results.set(entry.id, fails.length === 0);
    return fails.length === 0;
  };

  const verifyInput = (entry: LockEntry, receipt: AssetProvenanceReceipt, input: ProvenanceInput): string[] => {
    if (active.has(input.id) || input.id === entry.id) return [`cyclic provenance at ${input.id}`];
    if (input.id.startsWith('t3:')) {
      const source = byId.get(input.id);
      if (source === undefined) return [`unknown source ${input.id}: it is not in this game's lock`];
      const files = [{ path: source.path, sha256: source.sha256 }, ...(source.files ?? [])];
      const pin = pinFailure(input, files, source.path);
      if (pin) return [pin];
      if (active.size > MAX_DEPTH) return [`lineage of ${entry.id} is deeper than ${MAX_DEPTH}`];
      /* Report misuse of a failing source too: core CI has no grants, so there every source fails. */
      const failed = verifyEntry(source) ? [] : [`source ${input.id} fails provenance verification`];
      return [...failed, ...inputFailures(check, entry, receipt, input, source)];
    }
    const lineage = cardLineage(check.sources, input.id);
    if (typeof lineage === 'string') return [lineage];
    const source = check.sources.get(input.id)!;
    const pin = pinFailure(input, source.files, source.primary);
    if (pin) return [pin];
    const ancestors =
      input.role === 'contributing'
        ? lineage.flatMap((id) => materialFailures(check, entry, check.sources.get(id)!))
        : [];
    return [...inputFailures(check, entry, receipt, input, source), ...ancestors];
  };

  for (const entry of provenanceEntries(check.entries)) verifyEntry(entry);
  return findings;
}

function fixFor(check: ProvenanceCheck): string {
  const file = `<assets-root>/provenance-grants/${check.game ?? '<game>'}.json`;
  return `re-register with gm assets register <path> --receipt <receipt.json>, then ask an instance rights reviewer to grant ${check.operation} to a ${check.audience} audience in ${file}`;
}
