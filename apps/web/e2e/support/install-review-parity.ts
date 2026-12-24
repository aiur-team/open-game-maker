import type { Page, Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { authenticatedJson, installAuthRoutes } from '../fixtures/auth-routes';
import { installFrameAssetApi } from './mock-game-api';
import {
  fontCommand,
  gameId,
  inventoryCommand,
  matrixCommand,
  parityTasks,
  pcCommand,
  prototypeRound,
} from './review-parity-fixtures';
const FIXTURES = resolve(import.meta.dirname, '../../../../packages/gm-cli/qa/review-e2e');
const bridgeDesign = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/bridge-game/design/design.json'), 'utf8'),
) as unknown;

type Answer = { path: string; body: Record<string, unknown>; at: number };
type Api = { answers: Answer[]; roundAnswers: Record<string, unknown>[] };

// The APIs the Needs Review deck reads and answers through. An answered Command leaves its list and, for a game, lands
// in the game's review ledger, the way the server behaves.
export async function install(page: Page): Promise<Api> {
  await installAuthRoutes(page, { signedIn: true });
  const answers: Answer[] = [];
  const roundAnswers: Record<string, unknown>[] = [];
  const creator = [fontCommand(), inventoryCommand()];
  const core = [matrixCommand(), pcCommand()];
  const ledger: Record<string, unknown>[] = [];
  await installReviewMedia(page);
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/api/v1/me/tasks') return json(route, parityTasks(creator, core, url.origin));
    if (path === '/api/v1/me/commands') return json(route, { commands: creator, sessions: [] });
    if (path === '/api/v1/me/core-commands') return json(route, { commands: core, targets: [] });
    const answer = /\/commands\/([^/]+)\/answer$/.exec(path);
    if (answer && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      answers.push({ path: path + url.search, body, at: Date.now() });
      const list = path.startsWith('/api/v1/core/') ? core : creator;
      const index = list.findIndex(({ decision_id }) => decision_id === answer[1]);
      const [command] = list.splice(index, 1);
      if (command && 'game_id' in command) {
        const review = body.review as {
          likes: string[];
          dislikes: { option_id: string; reason?: string }[];
          notes?: string;
        };
        const label = (id: string) => command.options.find((option) => option.id === id)!.label;
        ledger.push({
          id: `rv_${answer[1]}`,
          game_id: gameId,
          job_id: null,
          ticket: command.ticket,
          title: command.title,
          command_id: command.command_id,
          decision_id: command.decision_id,
          question: command.question,
          option_id: body.option_id,
          likes: review.likes.map((id) => ({ option_id: id, label: label(id) })),
          dislikes: review.dislikes.map(({ option_id, reason }) => ({
            option_id,
            label: label(option_id),
            reason: reason ?? null,
          })),
          notes: review.notes ?? null,
          at: new Date().toISOString(),
        });
      }
      return authenticatedJson(route, { status: 'answered', decision_id: answer[1], option_id: body.option_id });
    }
    if (/^\/api\/v1\/core\/tickets\/[^/]+\/state$/.test(path)) return json(route, { state: 'in-review' });
    if (path === `/api/v1/games/${gameId}/reviews`) return authenticatedJson(route, { reviews: ledger });
    if (path === `/api/v1/games/${gameId}/review-rounds`) return json(route, { rounds: [prototypeRound()] });
    if (/\/review-rounds\/[^/]+\/answer$/.test(path)) {
      roundAnswers.push(route.request().postDataJSON() as Record<string, unknown>);
      return authenticatedJson(route, { status: 'answered' });
    }
    if (path === `/api/v1/games/${gameId}/previews`) return json(route, { previews: [] });
    /* The game's editor page, where a build link lands: the branch head is another build than the reviewed one. */
    if (path === `/api/v1/games/${gameId}`)
      return json(route, {
        id: gameId,
        ownerId: 'u1',
        title: 'Moon Vault',
        visibility: 'private',
        canEdit: true,
      });
    if (path === `/api/v1/games/${gameId}/branches/main/design`)
      return json(route, { rev: 3, buildId: 'b_head', doc: bridgeDesign });
    if (path === `/api/v1/games/${gameId}/builds/b_proto/design`)
      return json(route, { rev: 0, buildId: 'b_proto', doc: bridgeDesign });
    if (path === '/api/v1/notifications/stream') {
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    }
    if (path === '/api/v1/games') {
      return json(route, {
        games: [
          {
            id: gameId,
            ownerId: 'u1',
            title: 'Moon Vault',
            repo: null,
            createdAt: '2026-11-03T17:00:00.000Z',
          },
        ],
      });
    }
    if (path === '/api/v1/jobs') return json(route, { jobs: [] });
    if (/^\/api\/v1\/games\/[^/]+\/commands$/.test(path)) return json(route, { commands: [] });
    if (/^\/api\/v1\/games\/[^/]+\/workers$/.test(path)) return json(route, { workers: [] });
    if (path.endsWith('/branches')) return json(route, { branches: [] });
    if (path === '/api/v1/me') return json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    return json(route, { error: 'not_mocked', path }, 404);
  });
  await installFrameAssetApi(page);
  await page.goto('/all');
  return { answers, roundAnswers };
}

async function installReviewMedia(page: Page) {
  await page.route('**/qa-media/*', (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop()!;
    return route.fulfill({
      path: resolve(FIXTURES, file),
      contentType: file.endsWith('.mp4') ? 'video/mp4' : 'audio/mpeg',
    });
  });
  await page.route('**/media.example.test/*.svg', (route) => {
    const name = new URL(route.request().url()).pathname.slice(1, -4);
    return route.fulfill({ contentType: 'image/svg+xml', body: svg(name) });
  });
}

function svg(name: string): string {
  const hue = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><rect width="320" height="320" fill="hsl(${hue} 32% 30%)"/><text x="160" y="170" font-family="sans-serif" font-size="32" fill="#ebdbb2" text-anchor="middle">${name}</text></svg>`;
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}
