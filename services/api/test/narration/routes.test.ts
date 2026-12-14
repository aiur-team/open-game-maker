import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { asUser, installUsers, INTERNAL_TOKEN, makeApp, makeDeps, type TestUser } from '../helpers.js';
import { silentWav } from './helpers.js';

// The route builds its own renderer, so swap ffmpeg for the fake encoder at the process boundary.
vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  const { fakeTranscode } = await import('./helpers.js');
  return {
    ...original,
    execFile: (file: string, args: string[], _options: unknown, callback: (error: Error | null) => void) => {
      if (file !== '/usr/bin/ffmpeg') throw new Error(`unexpected execFile ${file}`);
      fakeTranscode(args[args.indexOf('-i') + 1]!, args.at(-1)!).then(() => callback(null), callback);
    },
  };
});

const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
const now = '2026-11-01T00:00:00.000Z';
const owner: TestUser = {
  kind: 'user',
  userId: 'u_narration_owner',
  displayName: 'Owner',
  email: 'owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};
const player: TestUser = {
  kind: 'user',
  userId: 'u_narration_player',
  displayName: 'Player',
  email: 'player@example.test',
  platformRole: 'none',
  capability: 'player',
};
const roots: string[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('narration routes', () => {
  it('allows the creator and builder service, rejects other actors, and limits batches', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ogm-narration-route-'));
    roots.push(root);
    const wavPath = join(root, 'render.wav');
    let renders = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/healthz')) return Response.json({ ok: true, provider: 'fake' });
        if (url.endsWith('/internal/narration') && init?.method === 'POST') {
          renders += 1;
          await writeFile(wavPath, silentWav());
          return Response.json({
            wav_path: wavPath,
            format: 'pcm_24000',
            alignment: [{ text: 'Hello.', start_ms: 0, end_ms: 1_000 }],
          });
        }
        return new Response(null, { status: 404 });
      }),
    );

    const deps = makeDeps();
    deps.config.voiceHostInternalUrl = 'http://127.0.0.1:40401';
    deps.config.voiceInternalSecret = 'voice-internal-test-secret';
    installUsers(deps, [owner, player]);
    deps.db
      .insert(schema.games)
      .values({
        id: gameId,
        ownerId: owner.userId,
        title: 'Narrated Game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now,
      })
      .run();
    const { app } = await makeApp(deps);
    const request = { lines: [{ id: 'intro', text: 'Hello.' }] };

    const created = await app.request(`/api/v1/games/${gameId}/narration/render`, {
      method: 'POST',
      headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    expect(created.status).toBe(200);
    const rendered = (await created.json()) as {
      id: string;
      cached: boolean;
      audio_id: string;
      alignment_id: string;
      audio_url: string;
      alignment_url: string;
    }[];
    expect(rendered).toMatchObject([
      { id: 'intro', cached: false, audio_id: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
    ]);
    const hex = rendered[0]!.audio_id.slice(7);
    expect(rendered[0]!.audio_url).toBe(`https://app.example.test/api/v1/games/${gameId}/narration/blobs/${hex}`);
    expect(rendered[0]!.alignment_url).toBe(
      `https://app.example.test/api/v1/games/${gameId}/narration/blobs/${rendered[0]!.alignment_id.slice(7)}`,
    );
    const asset = `/blobs/sha256/${hex}`;
    expect((await app.request(asset)).status).toBe(401);
    expect(
      (await app.request(asset, { headers: { ...asUser(player.userId), cookie: 'session=test' } })).status,
    ).not.toBe(200);
    expect((await app.request(asset, { headers: { ...asUser(owner.userId), cookie: 'session=test' } })).status).toBe(
      200,
    );
    const serviceAsset = `/api/v1/games/${gameId}/narration/blobs/${hex}`;
    expect((await app.request(serviceAsset)).status).toBe(401);
    expect(
      (
        await app.request(serviceAsset, {
          headers: { authorization: `Bearer ${INTERNAL_TOKEN}`, 'x-ogm-service': 'builder' },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(serviceAsset, {
          headers: { authorization: `Bearer ${INTERNAL_TOKEN}`, 'x-ogm-service': 'rooms' },
        })
      ).status,
    ).toBe(403);

    const builder = await app.request(`/api/v1/games/${gameId}/narration/render`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${INTERNAL_TOKEN}`,
        'x-ogm-service': 'builder',
        'content-type': 'application/json',
      },
      body: JSON.stringify(request),
    });
    expect(builder.status).toBe(200);
    expect(await builder.json()).toMatchObject([{ id: 'intro', cached: true }]);
    expect(renders).toBe(1);

    const deniedPlayer = await app.request(`/api/v1/games/${gameId}/narration/render`, {
      method: 'POST',
      headers: { ...asUser(player.userId), 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    expect(deniedPlayer.status).toBe(404);

    const deniedService = await app.request(`/api/v1/games/${gameId}/narration/render`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${INTERNAL_TOKEN}`,
        'x-ogm-service': 'rooms',
        'content-type': 'application/json',
      },
      body: JSON.stringify(request),
    });
    expect(deniedService.status).toBe(403);

    const tooMany = await app.request(`/api/v1/games/${gameId}/narration/render`, {
      method: 'POST',
      headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ lines: Array.from({ length: 26 }, (_, index) => ({ id: String(index), text: 'Hi' })) }),
    });
    expect(tooMany.status).toBe(400);
  });
});
