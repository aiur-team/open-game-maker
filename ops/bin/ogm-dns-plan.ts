// Pure half of ogm-dns: change-file validation, the allowlist and --confirm guards, and the plan against live records.

export type DnsRecord = {
  id?: string;
  type: string;
  name: string;
  content: string;
  ttl?: number;
  proxied?: boolean;
  priority?: number;
};
export type Change = DnsRecord & { action: 'add' | 'set' | 'delete' };
export type ChangeFile = { zone: string; changes: Change[] };
export type Policy = { zones: Record<string, { names: string[] }> };
export type Step = {
  change: Change;
  op: 'create' | 'update' | 'delete' | 'unchanged' | 'refused';
  before?: DnsRecord;
  after?: DnsRecord;
  reason?: string;
  confirm: string[];
};

const TYPES = new Set(['A', 'AAAA', 'CNAME', 'TXT', 'MX']);
const ACTIONS = new Set(['add', 'set', 'delete']);
const LABEL = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?)(?:\.[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?)*$/u;

export function readPolicy(raw: unknown): Policy {
  const zones = (raw as Policy | null)?.zones;
  if (!zones || typeof zones !== 'object' || Array.isArray(zones)) throw new Error('policy has no zones');
  for (const [zone, entry] of Object.entries(zones)) {
    if (!LABEL.test(zone) || !Array.isArray(entry?.names) || !entry.names.every((n) => typeof n === 'string')) {
      throw new Error(`policy zone ${zone} needs a names list`);
    }
  }
  return { zones };
}

/** Relative names ("preview", "@") and FQDNs ("preview.makeopen.games.") both become a lowercase FQDN. */
export function fqdn(name: string, zone: string): string {
  const lower = name.trim().toLowerCase().replace(/\.$/u, '');
  if (lower === '@' || lower === zone) return zone;
  const full = lower.endsWith(`.${zone}`) ? lower : `${lower}.${zone}`;
  if (!LABEL.test(full)) throw new Error(`invalid record name ${name}`);
  return full;
}

/** The allowlist entry for a name: "@" for the apex, otherwise the part left of the zone. */
function relative(name: string, zone: string): string {
  return name === zone ? '@' : name.slice(0, -(zone.length + 1));
}

function isSpf(record: DnsRecord): boolean {
  return record.type === 'TXT' && /^"?v=spf1(?:\s|"|$)/iu.test(record.content);
}

/** Why a record needs --confirm: MX, SPF, DMARC, the apex and weaver (mail and the live app). */
export function confirmReasons(record: DnsRecord, zone: string): string[] {
  const label = relative(record.name, zone);
  const reasons: string[] = [];
  if (record.type === 'MX') reasons.push('MX');
  if (isSpf(record)) reasons.push('SPF');
  if (label === '_dmarc') reasons.push('DMARC');
  if (label === '@') reasons.push('apex');
  if (label === 'weaver') reasons.push('weaver');
  return reasons;
}

function validChange(raw: unknown, zone: string, index: number): Change {
  const c = raw as Partial<Change> | null;
  const where = `change ${index + 1}`;
  if (!c || typeof c !== 'object') throw new Error(`${where} is not an object`);
  if (!ACTIONS.has(c.action as string)) throw new Error(`${where}: action must be add, set or delete`);
  const type = typeof c.type === 'string' ? c.type.toUpperCase() : '';
  if (!TYPES.has(type)) throw new Error(`${where}: type must be one of ${[...TYPES].join(', ')}`);
  if (typeof c.name !== 'string' || !c.name) throw new Error(`${where}: name is required`);
  const needsContent = c.action !== 'delete';
  if (c.content !== undefined && (typeof c.content !== 'string' || !c.content)) {
    throw new Error(`${where}: content must be a non-empty string`);
  }
  if (needsContent && c.content === undefined) throw new Error(`${where}: content is required`);
  if (c.ttl !== undefined && !(c.ttl === 1 || (Number.isInteger(c.ttl) && c.ttl >= 60 && c.ttl <= 86_400))) {
    throw new Error(`${where}: ttl must be 1 (auto) or 60-86400`);
  }
  if (c.proxied !== undefined && typeof c.proxied !== 'boolean') throw new Error(`${where}: proxied must be boolean`);
  if (needsContent && type === 'MX' && !(Number.isInteger(c.priority) && c.priority! >= 0 && c.priority! <= 65_535)) {
    throw new Error(`${where}: MX needs a priority 0-65535`);
  }
  const change: Change = { action: c.action!, type, name: fqdn(c.name, zone), content: c.content ?? '' };
  if (c.ttl !== undefined) change.ttl = c.ttl;
  if (c.proxied !== undefined) change.proxied = c.proxied;
  if (type === 'MX' && c.priority !== undefined) change.priority = c.priority;
  return change;
}

export function readChangeFile(raw: unknown): ChangeFile {
  const file = raw as Partial<ChangeFile> | null;
  if (typeof file?.zone !== 'string' || !LABEL.test(file.zone.toLowerCase())) {
    throw new Error('change file needs a zone name');
  }
  const zone = file.zone.toLowerCase();
  if (!Array.isArray(file.changes) || file.changes.length === 0) throw new Error('change file has no changes');
  return { zone, changes: file.changes.map((c, i) => validChange(c, zone, i)) };
}

function sameValue(a: string, b: string, type: string): boolean {
  if (type === 'TXT') return a.replace(/^"|"$/gu, '') === b.replace(/^"|"$/gu, '');
  return a.replace(/\.$/u, '').toLowerCase() === b.replace(/\.$/u, '').toLowerCase();
}

function target(change: Change, base?: DnsRecord): DnsRecord {
  const { action: _action, ...record } = change;
  return {
    ...record,
    ttl: change.ttl ?? base?.ttl ?? 1,
    proxied: change.proxied ?? base?.proxied ?? false,
    ...(change.type === 'MX' ? { priority: change.priority ?? base?.priority } : {}),
  };
}

function differs(before: DnsRecord, after: DnsRecord): boolean {
  return (
    !sameValue(before.content, after.content, before.type) ||
    before.ttl !== after.ttl ||
    Boolean(before.proxied) !== Boolean(after.proxied) ||
    before.priority !== after.priority
  );
}

function step(change: Change, records: DnsRecord[]): Omit<Step, 'confirm'> {
  const sameName = records.filter((r) => r.type === change.type && r.name.toLowerCase() === change.name);
  const exact = sameName.filter((r) => sameValue(r.content, change.content, change.type));
  if (change.action === 'delete') {
    const matches = change.content ? exact : sameName;
    if (matches.length === 0) return { change, op: 'unchanged', reason: 'no such record' };
    if (matches.length > 1) return { change, op: 'refused', reason: 'matches several records; give content' };
    return { change, op: 'delete', before: matches[0] };
  }
  if (change.action === 'add') {
    if (exact.length) return { change, op: 'unchanged', before: exact[0], reason: 'already present' };
    return { change, op: 'create', after: target(change) };
  }
  if (sameName.length > 1) return { change, op: 'refused', reason: 'several records share this name; use add/delete' };
  const before = sameName[0];
  if (!before) return { change, op: 'create', after: target(change) };
  const after = target(change, before);
  return differs(before, after) ? { change, op: 'update', before, after } : { change, op: 'unchanged', before };
}

/**
 * Each change is planned against the same live snapshot, so two changes may touch one type and name only as
 * add/delete pairs with distinct content (several MX records); anything else would write one record twice.
 */
function conflicts(changes: Change[]): Set<Change> {
  const groups = Map.groupBy(changes, (c) => `${c.type} ${c.name}`);
  const clashing = [...groups.values()].filter(
    (group) =>
      group.length > 1 &&
      (group.some((c) => c.action === 'set' || !c.content) ||
        new Set(group.map((c) => c.content.replace(/^"|"$/gu, ''))).size < group.length),
  );
  return new Set(clashing.flat());
}

/** Plan a change file against the zone's live records; nothing here writes. */
export function plan(file: ChangeFile, policy: Policy, records: DnsRecord[]): Step[] {
  const allowed = policy.zones[file.zone]?.names.map((n) => n.toLowerCase());
  const clashing = conflicts(file.changes);
  return file.changes.map((change) => {
    if (!allowed) return { change, op: 'refused', reason: `zone ${file.zone} is not in the policy`, confirm: [] };
    if (clashing.has(change)) {
      return { change, op: 'refused', reason: 'another change in this file touches the same record', confirm: [] };
    }
    if (!allowed.includes(relative(change.name, file.zone))) {
      return { change, op: 'refused', reason: `${change.name} is not on the ${file.zone} allowlist`, confirm: [] };
    }
    const result = step(change, records);
    const touched = [result.before, result.after, change].filter((r): r is DnsRecord => Boolean(r));
    const confirm = [...new Set(touched.flatMap((r) => confirmReasons(r, file.zone)))];
    return { ...result, confirm };
  });
}

export function describe(record: DnsRecord | undefined): string {
  if (!record) return '-';
  const priority = record.priority !== undefined ? `${record.priority} ` : '';
  const ttl = record.ttl === 1 || record.ttl === undefined ? 'auto' : String(record.ttl);
  return `${priority}${record.content} (ttl ${ttl}${record.proxied ? ', proxied' : ''})`;
}

export function formatStep(s: Step): string {
  const mark = { create: '+', update: '~', delete: '-', unchanged: '=', refused: '!' }[s.op];
  const head = `${mark} ${s.op} ${s.change.type} ${s.change.name}`;
  const body =
    s.op === 'refused'
      ? `: ${s.reason}`
      : s.op === 'unchanged'
        ? ` ${s.reason ?? describe(s.before)}`
        : ` ${describe(s.before)} -> ${describe(s.after)}`;
  const confirm = s.confirm.length && s.op !== 'refused' && s.op !== 'unchanged';
  return `${head}${body}${confirm ? ` [needs --confirm: ${s.confirm.join(', ')}]` : ''}`;
}
