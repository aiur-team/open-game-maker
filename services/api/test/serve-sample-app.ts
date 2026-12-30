/**
 * The app's own API over an empty database filled with invented data, for looking at pages that need content:
 *
 *   pnpm --filter @ogm/api exec tsx test/serve-sample-app.ts <out folder>
 *   OGM_API_PORT=8897 pnpm --filter @ogm/web exec vite preview --host 127.0.0.1 --port 23290 --strictPort
 *
 * With OGM_SAMPLE_HOST=localhost (and the preview opened at http://localhost:23290), passkeys work too: browsers refuse
 * an IP address as a passkey's relying party, and localhost counts as a secure page without HTTPS.
 *
 * Send on the Review screen reaches a stand-in for the Aiur link (sample-aiur.ts): OGM_SAMPLE_SEND=accept (default),
 * refuse (another answer wins) or offline (the link is down).
 *
 * A worker's workspace for one task sits in <out folder>/workspaces/lanterns: `gm ask` run there puts a question in the
 * app as a worker's would, and `gm command wait <id>` there reads the answer.
 *
 * It writes one Playwright storage state per account type to the folder: admin.json, maker.json, player.json. Nothing
 * leaves the machine: mail stays in the database, GitHub and the agents are answered by sample-data.ts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process, { argv, env } from 'node:process';
import { fileURLToPath } from 'node:url';

import { startBrowserSystem } from './browser-system-harness.js';
import { linkSampleQuestions, type SampleSend } from './sample-aiur.js';
import { fillSampleData, people, sampleQuestions, sampleTaskJob } from './sample-data.js';
import { registerWorkspace } from '../src/build-chat/outbox-relay.js';

const host = env.OGM_SAMPLE_HOST ?? '127.0.0.1';
const appOrigin = `http://${host}:${env.OGM_WEB_E2E_PORT ?? '23290'}`;
const out = resolve(argv[2] ?? '.');
const cards = join(out, 'requests');
mkdirSync(cards, { recursive: true });
env.OGM_REVIEW_CARDS_DIR = cards;

const system = await startBrowserSystem(appOrigin, undefined, undefined, undefined, {
  port: Number(env.OGM_API_PORT ?? '8897'),
  gamesPort: Number(env.OGM_GAMES_PORT ?? '10000'),
  workspaces: join(out, 'workspaces'),
});
const game = await fillSampleData(system, {
  gameBuild:
    env.OGM_TEST_TEMPLATE_DIST ?? fileURLToPath(new URL('../../../templates/game-2d/starter/dist', import.meta.url)),
  directory: cards,
});
linkSampleQuestions(system.deps, sampleQuestions, (env.OGM_SAMPLE_SEND ?? 'accept') as SampleSend);

/** Signs in with the emailed link, as a person does, and keeps the session for a browser. */
async function signIn(role: keyof typeof people) {
  const headers = { origin: appOrigin, 'content-type': 'application/json' };
  const body = JSON.stringify({ email: people[role].email, callbackURL: '/all' });
  const asked = await fetch(`${system.origin}/auth/sign-in/magic-link`, { method: 'POST', headers, body });
  if (!asked.ok) throw new Error(`sign-in for ${role} answered ${asked.status}: ${await asked.text()}`);
  const link = new URL(/https?:\/\/\S+/.exec(system.outbox().at(-1)?.text ?? '')?.[0] ?? '');
  const answer = await fetch(new URL(link.pathname + link.search, system.origin), { headers, redirect: 'manual' });
  const cookies = answer.headers.getSetCookie().map((line) => {
    const [pair] = line.split(';');
    const at = pair!.indexOf('=');
    return {
      ...{ name: pair!.slice(0, at), value: pair!.slice(at + 1), domain: host, path: '/', expires: -1 },
      ...{ httpOnly: true, secure: false, sameSite: 'Lax' },
    };
  });
  if (!cookies.length) throw new Error(`no session for ${role}: ${answer.status} ${answer.headers.get('location')}`);
  writeFileSync(join(out, `${role}.json`), JSON.stringify({ cookies, origins: [] }), { mode: 0o600 });
}
/* One task's build workspace: `gm ask` run inside it reaches the app the way a worker's question does. */
const workspace = join(out, 'workspaces', 'lanterns');
mkdirSync(join(workspace, '.gm', 'context'), { recursive: true });
writeFileSync(join(workspace, '.gm', 'context', 'job.json'), JSON.stringify({ job_id: sampleTaskJob }));
registerWorkspace(system.deps.sqlite, sampleTaskJob, workspace);

for (const role of Object.keys(people) as (keyof typeof people)[]) await signIn(role);
console.log(`[sample app] ready ${system.origin} ${JSON.stringify(game)}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void system.close());
