import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, writeIndex } from '@ogm/asset-cards';
import type { WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { ensureMainBranch } from '../src/design/store.js';
import { publishCatalog } from './publish-catalog.js';
import { classifiedBuild } from './release-fixtures.js';

export const ASSET = 't1:kenney-mini-dungeon/character-orc@2.0';
const AT = '2026-12-01T00:00:00.000Z';

export type Rpc = {
  jsonrpc: string;
  id: unknown;
  result: Record<string, unknown> & {
    content: { type: string; text: string; data?: string; mimeType?: string }[];
    isError?: boolean;
  };
  error?: { code: number; message: string };
};

/** A library whose orc has its file and a preview. The catalogue reads the address when it is first imported. */
async function library(): Promise<void> {
  const root = testTempDir('ogm-mcp-library-');
  cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
    recursive: true,
  });
  const keep = (path: string, bytes: string | Buffer) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), bytes);
  };
  const picture = { width: 8, height: 8, channels: 3, background: '#456' } as const;
  keep('previews/e0/e0b021c98b34a633-thumb.webp', await sharp({ create: picture }).webp().toBuffer());
  keep('packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/character-orc.glb', 'orc');
  keep('catalog.json', JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
  const index = await buildIndex(root);
  await writeIndex(root, index);
  await publishCatalog(root, index);
  vi.stubEnv('OGM_ASSETS_ROOT', root);
}

/** The app with a game that has a build, a ticket, a chat and a review, and what an MCP client sends. */
export async function mcpFixture() {
  await library();
  const { agentFixture, GAME } = await import('./agents.fixture.js');
  const base = await agentFixture();
  const { app, deps } = base;
  const { db } = deps;
  const artifactPath = join(deps.config.gamesRoot, GAME, 'mcp-build');
  mkdirSync(artifactPath, { recursive: true });
  writeFileSync(join(artifactPath, '.complete'), 'complete');
  ensureMainBranch(deps.sqlite, GAME, { id: 'mcp-main', now: new Date(AT) });
  db.insert(schema.builds)
    .values({
      ...{ id: 'mcp-build', gameId: GAME, branchId: 'mcp-main', ...classifiedBuild('a'.repeat(40)) },
      ...{ status: 'tested', artifact: 'present', artifactPath, createdAt: AT },
      ...{ sdkVersion: '1.0.0', saveSchemaVersion: 1, achievementCatalogHash: 'b'.repeat(64) },
    })
    .run();
  db.insert(schema.overrideSnapshots)
    .values({
      ...{ id: 'mcp-snapshot', gameId: GAME, branchId: 'mcp-main', buildId: 'mcp-build', headRev: 0, createdAt: AT },
      ...{ sha256: 'b'.repeat(64), foldSha: 'f'.repeat(40), entriesJson: '[]', entityOpsJson: '[]' },
    })
    .run();
  db.insert(schema.releases)
    .values({
      ...{
        id: 'mcp-release',
        gameId: GAME,
        seq: 1,
        version: '1.0.0',
        buildId: 'mcp-build',
        snapshotId: 'mcp-snapshot',
      },
      ...{
        gitTag: 'agent-game/v1.0.0',
        kind: 'publish',
        changelogJson: '{"summary":"First","items":[]}',
        publishedBy: base.user.id,
        publishedAt: AT,
      },
    })
    .run();
  const repository = { githubOwner: 'fixture', githubRepo: 'shared', githubPath: `games/${GAME}` };
  db.update(schema.games)
    .set({ ...repository, visibility: 'listed', releaseState: 'released', publishedReleaseId: 'mcp-release' })
    .where(eq(schema.games.id, GAME))
    .run();
  db.insert(schema.reviewRounds)
    .values({
      ...{ id: 'mcp-round', gameId: GAME, track: 'art', phase: 'mock', category: 'art', round: 1, ticket: '1' },
      ...{ sha: 'a'.repeat(40), media: '[]', question: 'Which look?', postedAt: AT },
    })
    .run();
  const ticket = (id: string, closedAt: string | null, title = `Ticket ${id}`) => ({
    ...{ ticket: id, title, labels: [`game:${GAME}`], closedAt, updatedAt: AT },
    ...{ outcome: 'Closed' as const, url: `https://github.com/fixture/shared/issues/${id}` },
  });
  const tickets = { open: [ticket('1', null)], closed: [ticket('2', AT)] };
  deps.config.aiurEnabled = false;
  deps.registry.trackerTickets = async (_repo, state) => ({ tickets: tickets[state], stale: false });
  deps.registry.trackerTicket = async (_repo, id) => tickets.open.find((open) => open.ticket === id) ?? null;
  deps.registry.ticketConversation = async () => [{ id: 'c1', text: 'The jump works', at: AT }];
  const read = async () => ({ state: 'open', blocked: false, held: false, pulls: [], labels: [] });
  deps.registry.workRunner = { read } as unknown as WorkRunner;
  deps.config.gameConversationEnabled = true;
  deps.gameConversation = { answer: vi.fn() };

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.request('/api/v1/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  const rpc = async (method: string, params: unknown, headers: Record<string, string>) =>
    (await (await post({ jsonrpc: '2.0', id: 1, method, params }, headers)).json()) as Rpc;
  const call = (name: string, args: unknown, headers: Record<string, string>) =>
    rpc('tools/call', { name, arguments: args }, headers);
  return { ...base, GAME, tickets, ticket, post, rpc, call };
}
