import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const CREATOR = {
  kind: 'user' as const,
  userId: 'u_look_creator',
  email: 'look@example.test',
  displayName: 'Look Creator',
  platformRole: 'none' as const,
  capability: 'creator' as const,
};
const cardFolder = 'review/pr-looks/core-3042-looks-round';
const url = (id: string) => `/api/catalog/style-families/${id}/thumbnail`;
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function assets() {
  const root = mkdtempSync(join(tmpdir(), 'ogm-look-thumbnails-'));
  roots.push(root);
  mkdirSync(join(root, cardFolder), { recursive: true });
  return root;
}

function appWith(root: string) {
  const deps = makeDeps();
  installUsers(deps, [CREATOR]);
  const app = createApp(deps);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  return app;
}

describe('approved look thumbnails', () => {
  it('streams all eight exact approved filenames privately and preserves generation metadata', async () => {
    const root = assets();
    const approved = [
      ['isometric-2d', 'look-isometric.png', false, 'Isometric', 53],
      ['pixel-art', 'look-pixel-art.png', false, 'Pixel art', 60],
      ['chunky-low-poly', 'look-chunky-low-poly.png', true, 'Chunky low poly', 80],
      ['detailed-low-poly', 'look-detailed-low-poly.png', true, 'Detailed low poly', 14],
      ['stylized-3d', 'look-stylized-3d.png', false, 'Stylized 3D', 13],
      ['photoreal', 'look-realistic-3d.png', false, 'Realistic 3D', 28],
      ['flat-cartoon', 'look-flat-cartoon.png', false, 'Flat cartoon', 100],
      ['sketch', 'look-sketch.png', false, 'Sketch', 6],
    ] as const;
    for (const [id, file] of approved) writeFileSync(join(root, cardFolder, file), id);
    const app = appWith(root);
    const response = await app.request(`${prefix}/style-families`, { headers: asUser(CREATOR.userId) });
    const families = (await response.json()) as {
      id: string;
      label: string;
      packs: unknown[];
      thumbnail: { url: string; aiGenerated: boolean };
    }[];
    expect(families.map((f) => [f.id, f.thumbnail, f.label, f.packs.length])).toEqual(
      approved.map(([id, , aiGenerated, label, count]) => [id, { url: url(id), aiGenerated }, label, count]),
    );
    for (const [id] of approved) {
      expect((await app.request(url(id))).status).toBe(401);
      const response = await app.request(url(id), { headers: asUser(CREATOR.userId) });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(await response.text()).toBe(id);
    }
  });

  it('rejects missing files, unapproved files and redirected directories', async () => {
    const root = assets();
    const app = appWith(root);
    const headers = asUser(CREATOR.userId);
    writeFileSync(join(root, cardFolder, 'look-unapproved.png'), 'private');
    expect((await app.request(url('unapproved'), { headers })).status).toBe(404);
    expect((await app.request(url('pixel-art'), { headers })).status).toBe(404);
    symlinkSync('look-unapproved.png', join(root, cardFolder, 'look-pixel-art.png'));
    expect((await app.request(url('pixel-art'), { headers })).status).toBe(404);
    rmSync(join(root, cardFolder), { recursive: true });
    mkdirSync(join(root, 'other'));
    writeFileSync(join(root, 'other', 'look-pixel-art.png'), 'private');
    symlinkSync(join(root, 'other'), join(root, cardFolder), 'dir');
    expect((await app.request(url('pixel-art'), { headers })).status).toBe(404);
  });
});
