// Resolve every record of a BIND zone file against one nameserver and report each rrset that differs.
// It checks only the names and types in the file: a record that exists on the server but not in the file goes unseen.
// Usage: ogm-dns-diff --server <nameserver> <zone file>. Exit 0 = match, 1 = differences, 2 = error.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

type Rrset = { name: string; type: string; values: Set<string> };

const NAME_TYPES = new Set(['CNAME', 'NS', 'PTR']);

function fail(message: string): never {
  process.stderr.write(`ogm-dns-diff: ${message}\n`);
  process.exit(2);
}

function tokenize(line: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === ';') break;
    if (/\s/u.test(ch)) {
      i += 1;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < line.length && line[j] !== '"') j += line[j] === '\\' ? 2 : 1;
      if (j >= line.length) throw new Error('unterminated quoted string');
      tokens.push(line.slice(i, j + 1));
      i = j + 1;
    } else {
      let j = i;
      while (j < line.length && !/[\s;"]/u.test(line[j])) j += 1;
      tokens.push(line.slice(i, j));
      i = j;
    }
  }
  return tokens;
}

function qualify(name: string, origin: string): string {
  if (name === '@') return origin;
  const lower = name.toLowerCase();
  if (!lower.endsWith('.') && !origin) throw new Error(`relative name ${name} needs $ORIGIN`);
  return lower.endsWith('.') ? lower : `${lower}.${origin}`;
}

/* TXT text as one string: quoted pieces joined, quotes and escapes removed. */
function txtText(tokens: string[]): string {
  return tokens.map((t) => (t.startsWith('"') ? t.slice(1, -1) : t).replace(/\\(.)/gu, '$1')).join('');
}

function normalize(type: string, tokens: string[], origin: string): string {
  if (type === 'TXT') return txtText(tokens);
  if (NAME_TYPES.has(type)) return qualify(tokens[0], origin);
  if (type === 'MX') return `${Number(tokens[0])} ${qualify(tokens[1], origin)}`;
  if (type === 'SRV') return `${tokens.slice(0, 3).map(Number).join(' ')} ${qualify(tokens[3], origin)}`;
  return tokens.join(' ').toLowerCase();
}

function parseZone(text: string): { origin: string; sets: Rrset[] } {
  const sets = new Map<string, Rrset>();
  let origin = '';
  let owner = '';
  text.split('\n').forEach((raw, index) => {
    try {
      const tokens = tokenize(raw);
      if (tokens.length === 0) return;
      if (tokens[0] === '$ORIGIN') {
        origin = qualify(tokens[1] ?? '', '');
        return;
      }
      if (tokens[0] === '$TTL') return;
      if (tokens[0].startsWith('$')) throw new Error(`unsupported directive ${tokens[0]}`);
      if (tokens.includes('(')) throw new Error('multi-line records are not supported');
      if (!/^\s/u.test(raw)) owner = qualify(tokens.shift() as string, origin);
      if (!owner) throw new Error('record has no owner name');
      if (/^\d+$/u.test(tokens[0] ?? '')) tokens.shift();
      if (tokens[0]?.toUpperCase() === 'IN') tokens.shift();
      const type = tokens.shift()?.toUpperCase();
      if (!type || tokens.length === 0) throw new Error('record has no type or data');
      if (type === 'SOA') return;
      const key = `${owner} ${type}`;
      const set = sets.get(key) ?? { name: owner, type, values: new Set<string>() };
      set.values.add(normalize(type, tokens, origin));
      sets.set(key, set);
    } catch (error) {
      throw new Error(`line ${index + 1}: ${(error as Error).message}`);
    }
  });
  if (!origin) throw new Error('no $ORIGIN line');
  if (sets.size === 0) throw new Error('no records to compare');
  return { origin, sets: [...sets.values()] };
}

function dig(server: string, name: string, type: string, mode: string[]): string {
  try {
    return execFileSync('dig', [...mode, '+norecurse', '+time=3', '+tries=2', `@${server}`, name, type], {
      encoding: 'utf8',
    });
  } catch (error) {
    const { status, stdout, stderr } = error as { status: number | null; stdout?: string; stderr?: string };
    const detail = `${stdout ?? ''}${stderr ?? ''}`.trim();
    throw new Error(`dig ${name} ${type} @${server} exited ${status}: ${detail}`);
  }
}

/* An empty answer from a server that does not serve the zone (REFUSED, a referral) would read as "every record
   missing"; require an authoritative NOERROR for the zone's SOA first. */
function assertAuthoritative(server: string, origin: string): void {
  const header = dig(server, origin, 'SOA', ['+noall', '+comments']);
  const status = /status: (\w+)/u.exec(header)?.[1];
  const flags = /flags:([^;]*);/u.exec(header)?.[1].trim().split(/\s+/u) ?? [];
  if (status !== 'NOERROR' || !flags.includes('aa')) {
    throw new Error(
      `${server} is not authoritative for ${origin} (status ${status ?? 'none'}, flags ${flags.join(' ')})`,
    );
  }
}

function resolve(server: string, set: Rrset): Set<string> {
  const out = dig(server, set.name, set.type, ['+short']);
  const lines = out.split('\n').filter((line) => line.trim() !== '');
  const bad = lines.find((line) => line.startsWith(';'));
  if (bad) throw new Error(`dig ${set.name} ${set.type} @${server}: ${bad}`);
  return new Set(lines.map((line) => normalize(set.type, tokenize(line), '')));
}

function main(): void {
  const { values, positionals } = parseArgs({
    options: { server: { type: 'string' } },
    allowPositionals: true,
  });
  if (!values.server || positionals.length !== 1) fail('usage: ogm-dns-diff --server <nameserver> <zone file>');
  let zone: { origin: string; sets: Rrset[] };
  try {
    zone = parseZone(readFileSync(positionals[0], 'utf8'));
  } catch (error) {
    fail(`${positionals[0]}: ${(error as Error).message}`);
  }
  const { origin, sets } = zone;
  try {
    assertAuthoritative(values.server, origin);
  } catch (error) {
    fail((error as Error).message);
  }
  let differences = 0;
  for (const set of sets) {
    let actual: Set<string>;
    try {
      actual = resolve(values.server, set);
    } catch (error) {
      fail((error as Error).message);
    }
    const missing = [...set.values].filter((v) => !actual.has(v));
    const extra = [...actual].filter((v) => !set.values.has(v));
    if (missing.length === 0 && extra.length === 0) continue;
    differences += 1;
    process.stdout.write(`DIFF ${set.name} ${set.type}\n`);
    for (const v of missing) process.stdout.write(`  - ${v}\n`);
    for (const v of extra) process.stdout.write(`  + ${v}\n`);
  }
  process.stdout.write(`${differences} of ${sets.length} rrsets differ at ${values.server}\n`);
  process.exit(differences === 0 ? 0 : 1);
}

main();
