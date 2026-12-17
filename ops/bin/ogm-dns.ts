// ogm-dns: agent DNS changes on Cloudflare through a scoped token, on Kevin's request only
// (skills/gm-core/references/dns.md). list [zone] | plan <change.json> | apply <change.json> [--confirm]
import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { env } from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  describe,
  formatStep,
  plan,
  readChangeFile,
  readPolicy,
  type DnsRecord,
  type Policy,
  type Step,
} from './ogm-dns-plan.ts';

class UsageError extends Error {}

type Settings = {
  command: string;
  arg?: string;
  api: string;
  token: string;
  policy: Policy;
  audit: string;
  attention?: string;
  confirm: boolean;
};

function readToken(path: string): string {
  let mode: number;
  try {
    mode = statSync(path).mode;
  } catch {
    throw new UsageError(
      `no Cloudflare DNS token at ${path}. Kevin creates a token limited to Zone.DNS:Edit on the zone ` +
        'and saves it there with mode 0600 (skills/gm-core/references/dns.md).',
    );
  }
  if (mode & 0o077) throw new UsageError(`${path} must be mode 0600 (chmod 600 ${path})`);
  const token = readFileSync(path, 'utf8').trim();
  if (!/^[!-~]+$/u.test(token)) throw new UsageError(`${path} does not hold a single-line token`);
  return token;
}

function readJson(path: string, what: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new UsageError(`cannot read the ${what} ${path} as JSON`);
  }
}

/** Fixture servers only: a loopback HTTP origin, so a test can never point the token at another host. */
function testApi(endpoint: string): string {
  if (URL.canParse(endpoint)) {
    const url = new URL(endpoint);
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/') return url.origin;
  }
  throw new UsageError('--test-endpoint requires an HTTP loopback origin');
}

function options(argv: string[]): Settings {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      token: { type: 'string' },
      policy: { type: 'string' },
      audit: { type: 'string' },
      attention: { type: 'string' },
      confirm: { type: 'boolean' },
      'test-endpoint': { type: 'string' },
    },
  });
  const [command, arg, ...rest] = positionals;
  if (!['list', 'plan', 'apply'].includes(command ?? '') || rest.length || (command !== 'list' && !arg)) {
    throw new UsageError('usage: ogm-dns list [zone] | plan <change.json> | apply <change.json> [--confirm]');
  }
  // Overriding the policy, audit log or token only works against a fixture server, so a real apply always uses the
  // reviewed allowlist and the host audit log.
  const test = values['test-endpoint'];
  if (!test && (values.policy || values.audit || values.token)) {
    throw new UsageError('--policy, --audit and --token are for --test-endpoint fixture runs only');
  }
  if (test && !values.token) throw new UsageError('--test-endpoint needs an explicit fixture --token');
  const policyPath = values.policy ?? fileURLToPath(new URL('../dns/policy.json', import.meta.url));
  const policy = readPolicy(readJson(policyPath, 'policy'));
  const config = join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'ogm/cloudflare/dns.token');
  return {
    command: command!,
    arg,
    api: test ? testApi(test) : 'https://api.cloudflare.com',
    token: readToken(values.token ?? config),
    policy,
    audit: values.audit ?? join(homedir(), '.local/state/ogm/dns-audit.log'),
    attention: values.attention || env.HS_ATTENTION || env.OGM_QA_ATTENTION,
    confirm: Boolean(values.confirm),
  };
}

type CfResponse<T> = {
  success?: boolean;
  errors?: { code?: number; message?: string }[];
  result?: T;
  result_info?: { total_pages?: number };
};

async function cf<T>(s: Settings, method: string, path: string, body?: unknown): Promise<CfResponse<T>> {
  let response: Response;
  try {
    response = await fetch(`${s.api}/client/v4${path}`, {
      method,
      headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error(`Cloudflare ${method} ${path} failed to connect`);
  }
  const json = (await response.json().catch(() => null)) as CfResponse<T> | null;
  if (!response.ok || !json?.success) {
    const errors = (json?.errors ?? []).map((e) => `${e.code ?? '?'} ${e.message ?? ''}`.trim()).join('; ');
    throw new Error(`Cloudflare ${method} ${path} returned HTTP ${response.status}${errors ? `: ${errors}` : ''}`);
  }
  return json;
}

async function zoneId(s: Settings, zone: string): Promise<string> {
  const found = await cf<{ id: string; name: string }[]>(s, 'GET', `/zones?name=${encodeURIComponent(zone)}`);
  const match = found.result?.find((z) => z.name === zone);
  if (!match) throw new Error(`the token cannot see zone ${zone}`);
  return match.id;
}

async function records(s: Settings, zone: string): Promise<DnsRecord[]> {
  const all: DnsRecord[] = [];
  for (let page = 1; ; page++) {
    const query = `?per_page=100&page=${page}`;
    const res = await cf<DnsRecord[]>(s, 'GET', `/zones/${zone}/dns_records${query}`);
    for (const r of res.result ?? []) {
      const { id, type, name, content, ttl, proxied, priority } = r;
      all.push({ id, type, name: name.toLowerCase(), content, ttl, proxied, priority });
    }
    if (page >= (res.result_info?.total_pages ?? 1)) return all;
  }
}

function payload(record: DnsRecord) {
  const { id: _id, ...body } = record;
  return body;
}

function alert(s: Settings, message: string): void {
  const line = `HS_ATTENTION dns: ${message}`;
  console.log(line);
  if (s.attention) {
    appendFileSync(s.attention, `- ${new Date().toISOString().slice(11, 16)}Z ${line}\n`, { mode: 0o600 });
  }
}

/** One Cloudflare batch call: it runs as a single transaction, so a rejected record leaves the zone untouched. */
async function apply(s: Settings, zone: string, id: string, writes: Step[]): Promise<void> {
  // An unwritable audit log must stop the run before DNS changes, not after.
  mkdirSync(dirname(s.audit), { recursive: true, mode: 0o700 });
  appendFileSync(s.audit, '', { mode: 0o600 });
  const batch = {
    deletes: writes.filter((st) => st.op === 'delete').map((st) => ({ id: st.before!.id })),
    puts: writes.filter((st) => st.op === 'update').map((st) => ({ id: st.before!.id, ...payload(st.after!) })),
    posts: writes.filter((st) => st.op === 'create').map((st) => payload(st.after!)),
  };
  let error: string | undefined;
  try {
    await cf(s, 'POST', `/zones/${id}/dns_records/batch`, batch);
  } catch (cause) {
    error = (cause as Error).message;
  }
  const at = new Date().toISOString();
  for (const st of writes) {
    const { type, name } = st.change;
    const before = st.before ? payload(st.before) : null;
    const entry = { at, zone, op: st.op, type, name, before, after: st.after ?? null, confirmed: st.confirm };
    appendFileSync(s.audit, `${JSON.stringify(error ? { ...entry, error } : entry)}\n`);
    const summary = `${st.op} ${type} ${name}: ${describe(st.before)} -> ${describe(st.after)}`;
    alert(s, error ? `FAILED ${summary}: ${error}` : summary);
  }
  if (error) throw new Error(`${error}; Cloudflare applied none of the ${writes.length} change(s)`);
}

async function run(s: Settings): Promise<number> {
  if (s.command === 'list') {
    const zones = Object.keys(s.policy.zones);
    const zone = s.arg?.toLowerCase() ?? (zones.length === 1 ? zones[0] : undefined);
    if (!zone || !zones.includes(zone)) throw new UsageError(`name a policy zone: ${zones.join(', ')}`);
    for (const r of await records(s, await zoneId(s, zone))) console.log(`${r.type} ${r.name} ${describe(r)}`);
    return 0;
  }
  const file = readChangeFile(readJson(s.arg!, 'change file'));
  if (!s.policy.zones[file.zone]) throw new UsageError(`zone ${file.zone} is not in the policy`);
  const id = await zoneId(s, file.zone);
  const steps = plan(file, s.policy, await records(s, id));
  for (const st of steps) console.log(formatStep(st));
  const refused = steps.filter((st) => st.op === 'refused');
  const writes = steps.filter((st) => st.op === 'create' || st.op === 'update' || st.op === 'delete');
  const unconfirmed = writes.filter((st) => st.confirm.length);
  if (refused.length) {
    console.error(`ogm-dns: ${refused.length} change(s) refused; nothing was applied`);
    return 1;
  }
  if (s.command === 'plan') return 0;
  if (unconfirmed.length && !s.confirm) {
    console.error('ogm-dns: this touches mail, the apex or weaver; rerun with --confirm only if Kevin asked for it');
    return 1;
  }
  if (writes.length) await apply(s, file.zone, id, writes);
  console.log(`ogm-dns: applied ${writes.length} change(s) to ${file.zone}`);
  return 0;
}

try {
  process.exitCode = await run(options(process.argv.slice(2)));
} catch (error) {
  console.error(`ogm-dns: ${(error as Error).message}`);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
