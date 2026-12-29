import type { AgentScope, AgentSignInResponse, AgentTokenResponse } from '@ogm/contracts/agents';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { APP_ORIGIN, signIn } from './auth-helpers.js';
import { makeApp, makeDeps } from './helpers.js';

export const EMAIL = 'kim@example.com';
export const OTHER = 'sam@example.com';
export const GAME = 'agent-game';
export const OTHERS_GAME = 'game-of-another';

/** The app with real sessions, two signed-in people, and a private game for each. */
export async function agentFixture(on = true) {
  const deps = makeDeps();
  deps.config.appOrigin = APP_ORIGIN;
  if (on) deps.config.agentSignIn = true;
  const { app, mounted } = await makeApp(deps);
  const mail = () => deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY rowid').all() as { text: string }[];
  const person = async (email: string) => {
    const { session } = await signIn(app, mail, email);
    const { id } = deps.db.select().from(schema.user).where(eq(schema.user.email, email)).get()!;
    return { id, email, headers: { cookie: session, origin: APP_ORIGIN } };
  };
  const user = await person(EMAIL);
  const other = await person(OTHER);
  const game = { repoVisibility: 'private', visibility: 'private', createdAt: '2026-12-01T00:00:00.000Z' } as const;
  deps.db
    .insert(schema.games)
    .values([
      { ...game, id: GAME, slug: GAME, ownerId: user.id, title: 'Own game' },
      { ...game, id: OTHERS_GAME, slug: OTHERS_GAME, ownerId: other.id, title: 'Game of another' },
    ])
    .run();

  const send = (path: string, headers: Record<string, string> = {}, body?: unknown, method?: string) =>
    app.request(path.startsWith('/') && !path.startsWith('/api') ? `/api/v1${path}` : path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const start = async (scopes: AgentScope[] = ['read', 'make'], names = {}) => {
    const response = await send(
      '/agents/sign-ins',
      {},
      { clientName: 'Test agent', machineName: 'Test laptop', scopes, ...names },
    );
    if (response.status !== 201) throw new Error(`start ${response.status}`);
    return (await response.json()) as AgentSignInResponse;
  };
  const approve = (userCode: string, scopes: AgentScope[], headers: Record<string, string> = user.headers) =>
    send(`/agents/sign-ins/${userCode}/approve`, headers, { scopes });
  const poll = (deviceCode: string) => send('/agents/token', {}, { deviceCode });
  /** The whole sign-in: started, approved by the user, and the credential that the poll gives. */
  const agent = async (scopes: AgentScope[] = ['read', 'make'], who = user) => {
    const started = await start(scopes);
    const approved = await approve(started.userCode, scopes, who.headers);
    if (approved.status !== 204) throw new Error(`approve ${approved.status}`);
    const token = (await (await poll(started.deviceCode)).json()) as AgentTokenResponse;
    return { ...token, headers: { authorization: `Bearer ${token.token}` } };
  };
  const role = (email: string, value: 'player' | 'maker' | 'admin') =>
    deps.db.update(schema.allowedUsers).set({ role: value }).where(eq(schema.allowedUsers.email, email)).run();
  return { app, deps, mounted, mail, user, other, send, start, approve, poll, agent, role };
}

export const errorOf = async (response: Response) =>
  [response.status, ((await response.json()) as { error: string }).error] as const;
