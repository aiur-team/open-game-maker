import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import {
  AgentSelfResponseSchema,
  AgentSignInRequestSchema,
  AgentSignInResponseSchema,
  AgentTokenRequestSchema,
  AgentTokenResponseSchema,
  type AgentPollError,
  type AgentSignInRequest,
} from '@ogm/contracts/agents';
import { onTestFinished } from 'vitest';

const secret = () => randomBytes(32).toString('base64url');

/** An app that answers the agent routes of #4691 as `services/api/src/agents/routes.ts` does. */
export async function fakeApp() {
  const state = {
    on: true,
    /** What the next polls say; `ok` gives a credential. */
    polls: [] as (AgentPollError | 'ok' | 'down')[],
    started: [] as AgentSignInRequest[],
    live: new Set<string>(),
    /** Every credential and device code ever given, for "never shown" checks. */
    secrets: [] as string[],
    /** What a signed-in agent is told on other routes, by method and path. */
    answers: {} as Record<string, [status: number, body?: unknown]>,
    games: [{ id: 'g1', slug: 'star-garden', title: 'Star Garden', abilities: ['play', 'edit'] }],
    /** Routes that answer with something else than JSON, or that break off. */
    raw: {} as Record<string, (response: ServerResponse) => void>,
    /** What was sent to those routes. */
    sent: [] as { line: string; type?: string; bytes: Buffer }[],
    requests: [] as { line: string; authorization?: string; internal?: string; body?: unknown }[],
  };
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const bytes = Buffer.concat(chunks);
      const text = bytes.toString('utf8');
      const line = `${request.method} ${request.url}`;
      const { authorization } = request.headers;
      state.requests.push({
        line,
        authorization,
        internal: request.headers['x-ogm-internal'] as string | undefined,
        body: text && !request.headers['content-type']?.startsWith('image/') ? JSON.parse(text) : undefined,
      });
      const send = (status: number, body?: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(body === undefined ? undefined : JSON.stringify(body));
      };
      const token = authorization?.replace('Bearer ', '') ?? '';
      if (!state.on) return send(404, { error: 'agent_sign_in_off' });
      if (line === 'POST /api/v1/agents/sign-ins') {
        state.started.push(AgentSignInRequestSchema.parse(JSON.parse(text)));
        const deviceCode = `ogs1.${secret()}`;
        state.secrets.push(deviceCode);
        return send(
          201,
          AgentSignInResponseSchema.parse({
            deviceCode,
            userCode: `BCDF-GHJ${'KLMNPQ'[state.started.length % 6]}`,
            verificationUri: `${origin}/connect/agent`,
            verificationUriComplete: `${origin}/connect/agent?code=BCDF-GHJ${'KLMNPQ'[state.started.length % 6]}`,
            expiresIn: 600,
            interval: 5,
          }),
        );
      }
      if (line === 'POST /api/v1/agents/token') {
        AgentTokenRequestSchema.parse(JSON.parse(text));
        const answer = state.polls.shift() ?? 'authorization_pending';
        if (answer === 'down') return send(502, { error: 'bad_gateway' });
        if (answer !== 'ok') return send(400, { error: answer });
        const agentId = 'agt_01KDN0000000000000000000A1';
        const given = `oga1.${agentId}.${secret()}`;
        state.secrets.push(given);
        state.live.add(given);
        return send(
          200,
          AgentTokenResponseSchema.parse({ token: given, agentId, expiresAt: '2027-01-28T12:00:00.000Z' }),
        );
      }
      if (!state.live.has(token)) return send(401, { error: 'agent_credential_invalid' });
      if (line === 'DELETE /api/v1/me/agent') {
        state.live.delete(token);
        return send(204);
      }
      if (line === 'GET /api/v1/me/agent')
        return send(
          200,
          AgentSelfResponseSchema.parse({
            agentId: 'agt_01KDN0000000000000000000A1',
            displayName: 'Kim',
            role: 'maker',
            expiresAt: '2027-01-28T12:00:00.000Z',
            games: state.games,
          }),
        );
      if (state.raw[line]) return state.raw[line](response);
      const answer = state.answers[line];
      if (answer) {
        state.sent.push({ line, type: request.headers['content-type'], bytes });
        return send(...answer);
      }
      return send(403, { error: 'agent_route_closed' });
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, state };
}

/** Every file below a folder, with its content and mode. */
export function filesBelow(folder: string): { path: string; text: string; mode: number }[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return { path, text: readFileSync(path, 'utf8'), mode: statSync(path).mode & 0o777 };
    });
}
