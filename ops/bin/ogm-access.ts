// Cloudflare Access for the staging preview tunnel (#3315), as code. Dry run by default: prints the intended apps and
// policies. `--apply` upserts them by name and domain through the Cloudflare API.
//   preview.<domain>        allow: the addresses in ~/.config/ogm/cloudflare/access-allow.txt, nobody else
//   games-staging.<domain>  bypass: Safari keeps Access cookies out of sandboxed third-party game frames, so this host
//                           relies on the games host's own grant check (OGM_ENFORCE_FRAME_ASSET_AUTH)
// Hostnames come from web.env OGM_WEB_PREVIEW_TUNNEL_ORIGIN and games.env OGM_GAMES_STAGING_ORIGIN. --apply reads the
// account id from ~/.config/ogm/cloudflare/account-id and an API token (Access: Apps and Policies, Edit) from
// ~/.config/ogm/cloudflare/api.token. Tokens and env files are never printed.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type Rule = { email: { email: string } } | { everyone: Record<string, never> };
type Policy = { name: string; decision: 'allow' | 'bypass'; include: Rule[]; exclude: Rule[]; require: Rule[] };
type App = {
  name: string;
  domain: string;
  type: 'self_hosted';
  session_duration: string;
  app_launcher_visible: boolean;
  policy: Policy;
};

const home = homedir();
const envDir = process.env.OGM_ENV_DIR || join(home, '.config', 'ogm', 'env');
const cloudflareDir = process.env.OGM_CLOUDFLARE_DIR || join(home, '.config', 'ogm', 'cloudflare');
const api = process.env.OGM_CLOUDFLARE_API || 'https://api.cloudflare.com/client/v4';

function fail(message: string): never {
  process.stderr.write(`ogm-access: ${message}\n`);
  process.exit(1);
}

// Read only this name; the env files also hold secrets.
function envValue(unit: string, name: string): string {
  const file = join(envDir, `${unit}.env`);
  const line = existsSync(file)
    ? readFileSync(file, 'utf8')
        .split(/\r?\n/u)
        .filter((item) => item.startsWith(`${name}=`))
        .at(-1)
    : undefined;
  return (line ?? '')
    .slice(name.length + 1)
    .trim()
    .replace(/^(['"])(.*)\1$/u, '$2');
}

function host(unit: string, name: string, prefix: string): string {
  const match = new RegExp(`^https://(${prefix}\\.[a-z0-9-]+(?:\\.[a-z0-9-]+)+)/?$`, 'u').exec(envValue(unit, name));
  return match?.[1] ?? fail(`set ${name} in ${unit}.env to https://${prefix}.<domain>`);
}

function allowList(): string[] {
  const file = join(cloudflareDir, 'access-allow.txt');
  if (!existsSync(file)) fail(`list the allowed addresses in ${file}, one per line`);
  const emails = readFileSync(file, 'utf8')
    .split(/\r?\n/u)
    .map((line) => line.replace(/#.*/u, '').trim().toLowerCase())
    .filter(Boolean);
  const bad = emails.find((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email));
  if (bad !== undefined) fail(`an entry in ${file} is not an email address`);
  if (!emails.length) fail(`${file} lists no addresses; Access would let nobody in`);
  return [...new Set(emails)];
}

function plan(previewHost: string, gamesHost: string, emails: string[]): App[] {
  const policy = (name: string, decision: Policy['decision'], include: Rule[]): Policy => ({
    name,
    decision,
    include,
    exclude: [],
    require: [],
  });
  const app = (name: string, domain: string, rule: Policy): App => ({
    name,
    domain,
    type: 'self_hosted',
    session_duration: '24h',
    app_launcher_visible: false,
    policy: rule,
  });
  return [
    app(
      'OGM staging preview',
      previewHost,
      policy(
        'OGM staging preview allow list',
        'allow',
        emails.map((email) => ({ email: { email } })),
      ),
    ),
    app('OGM staging games', gamesHost, policy('OGM staging games bypass', 'bypass', [{ everyone: {} }])),
  ];
}

type Listed = { id: string; name?: string; domain?: string };

async function call(token: string, method: string, path: string, body?: object): Promise<unknown> {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  const answer = (await response.json().catch(() => null)) as {
    success?: boolean;
    result?: unknown;
    errors?: { message?: string }[];
  } | null;
  if (!response.ok || answer?.success !== true) {
    const reason = answer?.errors?.map((error) => error.message).join('; ') || `HTTP ${response.status}`;
    fail(`${method} ${path.replace(/\/accounts\/[^/]+/u, '/accounts/<account>')} failed: ${reason}`);
  }
  return answer.result;
}

async function upsert(token: string, base: string, match: (item: Listed) => boolean, body: object): Promise<string> {
  const listed = ((await call(token, 'GET', `${base}?per_page=1000`)) ?? []) as Listed[];
  const found = listed.filter(match);
  if (found.length > 1) fail(`more than one ${base.split('/').at(-1)} entry matches; remove the duplicate first`);
  const result = found[0]
    ? await call(token, 'PUT', `${base}/${found[0].id}`, body)
    : await call(token, 'POST', base, body);
  return (result as Listed).id;
}

async function apply(apps: App[]): Promise<void> {
  const read = (name: string) => {
    const file = join(cloudflareDir, name);
    const value = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
    return value || fail(`put the ${name} in ${file}`);
  };
  const account = read('account-id');
  if (!/^[0-9a-f]{32}$/u.test(account)) fail('account-id must be the 32-character Cloudflare account id');
  const token = read('api.token');
  const root = `/accounts/${account}/access`;
  for (const { policy, ...app } of apps) {
    const policyId = await upsert(token, `${root}/policies`, (item) => item.name === policy.name, policy);
    await upsert(token, `${root}/apps`, (item) => item.domain === app.domain, {
      ...app,
      policies: [{ id: policyId, precedence: 1 }],
    });
    process.stdout.write(`applied: ${app.domain} (${policy.decision})\n`);
  }
}

const args = process.argv.slice(2);
if (args.length > 1 || (args[0] !== undefined && args[0] !== '--apply')) {
  process.stderr.write('usage: ogm-access [--apply]\n');
  process.exit(64);
}
if (!/^(?:https:\/\/|http:\/\/127\.0\.0\.1:\d+\/)/u.test(api)) fail('OGM_CLOUDFLARE_API must be https');
const apps = plan(
  host('web', 'OGM_WEB_PREVIEW_TUNNEL_ORIGIN', 'preview'),
  host('games', 'OGM_GAMES_STAGING_ORIGIN', 'games-staging'),
  allowList(),
);
if (args[0] === '--apply') await apply(apps);
else process.stdout.write(`dry run (pass --apply to write it):\n${JSON.stringify(apps, null, 2)}\n`);
