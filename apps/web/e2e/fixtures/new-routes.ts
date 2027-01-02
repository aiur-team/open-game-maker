import { readFileSync } from 'node:fs';

import type { Page, Route } from '@playwright/test';

const catalog = JSON.parse(readFileSync(new URL('./style-families.json', import.meta.url), 'utf8')) as unknown;
const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
const sessionId = 's_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
const scopeJobId = `draft:${sessionId}`;
const sprite = {
  id: 'e2e:smallscaleint-knight',
  title: 'Knight',
  kind: 'sprite',
  pack: { id: 'smallscaleint-knight', title: 'Knight' },
  license: 'CC0',
  rights: { uses: ['in-game', 'vision-input'], attribution: null },
  aiGenerated: false,
  previews: {},
  usedIn: [],
};

export type NewRouteState = {
  admissions: Array<Record<string, unknown>>;
  gameCreations: number;
  gameRequests: Array<Record<string, unknown>>;
  logoRequests: Array<Record<string, unknown>>;
  draftAttachments: Array<Record<string, unknown>>;
  draftCompletions: number;
  scopeMessages: string[];
  scopeRequests: Array<Record<string, unknown>>;
  allowlistChanges: Array<{ method: string; ids: string[] }>;
};

export async function installNewRoutes(page: Page, knightKind = 'sprite'): Promise<NewRouteState> {
  const knight = { ...sprite, kind: knightKind };
  const state: NewRouteState = {
    admissions: [],
    gameCreations: 0,
    gameRequests: [],
    logoRequests: [],
    draftAttachments: [],
    draftCompletions: 0,
    scopeMessages: [],
    scopeRequests: [],
    allowlistChanges: [],
  };
  let scopeAgreed = false;
  let scopePromoted = false;
  const scopeTurns = [message('m_builder', 'agent', 'Three small islands will make a good first version.')];

  await page.route('**/api/catalog/style-families', (route) => json(route, catalog));
  await page.route('**/api/catalog/style-families/*/thumbnail', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#458588"/></svg>',
    }),
  );
  await page.route('**/api/catalog/browser', (route) => {
    const { path } = route.request().postDataJSON() as { path: string[] };
    const location = path.join('/');
    const next =
      location === 'visual'
        ? { id: 'pixel', label: 'Pixel art' }
        : location === 'visual/pixel'
          ? { id: 'smallscaleint', label: 'SSI (SmallScaleInt)' }
          : location === 'visual/pixel/smallscaleint'
            ? { id: 'characters', label: 'Characters' }
            : undefined;
    return json(route, {
      trail: [],
      categories: next ? [{ ...next, count: 1, packs: 1, samples: [knight] }] : [],
      packs: path[0] === 'visual' ? { 'smallscaleint-knight': 1 } : {},
      assets: location === 'visual/pixel/smallscaleint/characters' ? [knight] : [],
      nextCursor: null,
    });
  });
  await page.route(`**/api/catalog/assets/${encodeURIComponent(knight.id)}`, (route) => json(route, knight));
  await page.route('**/api/catalog/packs', (route) =>
    json(route, {
      packs: [
        {
          id: 'smallscaleint-knight',
          title: 'Knight',
          license: 'CC0',
          rights: { uses: ['in-game', 'vision-input'], attribution: null },
        },
      ],
    }),
  );
  await page.route('**/api/catalog/assets?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const pack = query.get('pack');
    if (!pack) return json(route, { assets: [], facets: { pack: { 'smallscaleint-knight': 1 } }, nextCursor: null });
    return json(route, {
      assets: pack === knight.pack.id ? [knight] : [],
      nextCursor: null,
    });
  });
  await page.route('**/api/catalog/usage?*', (route) => json(route, { count: 0 }));
  await page.route('**/blobs/sha256/*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#458588"/></svg>',
    }),
  );
  await page.route('**/e2e/*', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('.mp4'))
      return route.fulfill({ status: 200, contentType: 'video/mp4', body: Buffer.from([0, 0, 0, 0]) });
    if (path.endsWith('.gif'))
      return route.fulfill({
        status: 200,
        contentType: 'image/gif',
        body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
      });
    return route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#458588"/></svg>',
    });
  });
  await page.route('**/api/v1/games', async (route) => {
    if (route.request().method() === 'POST') {
      state.gameCreations += 1;
      state.gameRequests.push(route.request().postDataJSON() as Record<string, unknown>);
      return json(route, { id: gameId }, 201);
    }
    return json(route, { games: [] });
  });
  await page.route('**/api/v1/new-game/logos', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.logoRequests.push(body);
    // One image per chat message (core #3049); the Background tab's requests name their kind.
    const kind = body.kind === 'background' ? 'background' : 'logo';
    return json(route, {
      id: `${kind}-batch-${state.logoRequests.length}`,
      status: 'ready',
      options: [
        {
          index: 0,
          url: `/e2e/${kind}-${state.logoRequests.length}-0.svg`,
          meta: { aiGenerated: true, source: 'browser fixture' },
        },
      ],
    });
  });
  await page.route('**/api/v1/games/*/assets/allowlist', (route) => {
    const method = route.request().method();
    if (method === 'GET') return json(route, { assets: [] });
    const { ids } = route.request().postDataJSON() as { ids: string[] };
    state.allowlistChanges.push({ method, ids });
    return json(route, { ok: true });
  });
  await page.route('**/api/v1/new-game/unfinished', (route) =>
    route.request().method() === 'GET' ? json(route, { unfinished: null }) : route.fulfill({ status: 204 }),
  );
  await page.route('**/api/v1/game-drafts', (route) => {
    state.scopeRequests.push(route.request().postDataJSON() as Record<string, unknown>);
    return json(route, { draftId: sessionId, jobId: `draft:${sessionId}`, status: 'open' }, 201);
  });
  await page.route(/\/api\/v1\/game-drafts\/[^/?]+$/, (route) =>
    json(route, {
      sessionId,
      chatJobId: `draft:${sessionId}`,
      revision: scopeAgreed ? 1 : 0,
      status: scopePromoted ? 'promoted' : scopeAgreed ? 'agreed' : 'open',
      choices: {
        genre: 'Adventure',
        vibe: 'Moonlit',
        family: 'smallscaleint',
        world: 'Sky islands',
        players: 'single',
        pov: 'iso',
      },
      ...(scopeAgreed ? { scope: agreedScope() } : {}),
    }),
  );
  await page.route(/\/api\/v1\/game-drafts\/[^/?]+\/attach-game$/, async (route) => {
    state.draftAttachments.push(route.request().postDataJSON() as Record<string, unknown>);
    return json(route, { draftId: sessionId, gameId }, 200);
  });
  await page.route(/\/api\/v1\/game-drafts\/[^/?]+\/complete$/, async (route) => {
    scopePromoted = true;
    state.draftCompletions += 1;
    return route.fulfill({ status: 204 });
  });
  await page.route(/\/api\/v1\/game-drafts\/[^/?]+\/abandon$/, (route) => route.fulfill({ status: 204 }));
  await page.route('**/api/v1/jobs/*/chat*', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { text: string };
      state.scopeMessages.push(body.text);
      scopeAgreed = true;
      const sent = message(`m_creator_${scopeTurns.length}`, 'creator', body.text, new Date().toISOString());
      scopeTurns.push(
        sent,
        message(
          `m_builder_${scopeTurns.length}`,
          'agent',
          'We have enough for the first plan.',
          new Date(Date.now() + 1).toISOString(),
        ),
      );
      return json(route, sent, 201);
    }
    const since = Number(new URL(route.request().url()).searchParams.get('since') ?? 0);
    const events = scopeTurns
      .slice(since)
      .map((turn, index) => `id: ${since + index + 1}\nevent: message\ndata: ${JSON.stringify(turn)}\n\n`);
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: events.join('') || ': waiting\n\n' });
  });
  await page.route('**/api/v1/jobs', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.admissions.push(body);
    if (state.admissions.length === 1) {
      return json(
        route,
        {
          error: 'allowance_exceeded',
          remainingUnits: 1.2,
          resetsAt: '2026-11-02T07:00:00.000Z',
          offers: ['queue'],
        },
        402,
      );
    }
    return json(
      route,
      {
        jobId: 'j_new',
        state: 'queued',
        reservation: { sizeClass: 'medium', confidence: 'low' },
        reservationUnits: 3,
        slot: 'new_game',
        position: 1,
      },
      202,
    );
  });
  await page.route('**/api/v1/jobs?gameId=*', (route) => json(route, { jobs: [] }));
  await page.route('**/api/v1/budget/status', (route) =>
    json(route, {
      units: 1.2,
      label: 'coins',
      remainingPercent: 40,
      unitLabel: 'coins',
      resetsAt: '2026-11-02T07:00:00.000Z',
      freeSlots: { new_game: 1, edit: 1 },
      queued: [],
    }),
  );
  await page.route('**/api/v1/voice/token', (route) => json(route, { error: 'unavailable' }, 503));
  await page.route('**/api/v1/notifications/stream', (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': connected\n\n' }),
  );
  return state;
}

function agreedScope() {
  return {
    session_id: sessionId,
    revision: 1,
    title: 'Adventure',
    summary: 'Deliver bread between three floating islands.',
    scope: { included: ['three islands'], excluded: ['online multiplayer'] },
    tickets: [
      {
        key: 'game',
        title: 'Build the game',
        skills: [],
        dependsOn: [],
        acceptanceCriteria: ['A delivery is playable.'],
      },
    ],
    complexity: 2,
    open_questions: [],
    ideas: [],
  };
}

function message(id: string, actor: 'creator' | 'agent', text: string, at = '2026-11-01T09:12:30.000Z') {
  return { id, job_id: scopeJobId, at, actor, kind: 'text', text };
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}
