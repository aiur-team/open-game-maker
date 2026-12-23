import { describe, expect, it } from 'vitest';

import { archiveOf, builtFiles, completeRun, ids, upload, world } from './fixtures.js';

describe('the game title when a build publishes', () => {
  // Kevin renamed Blobs to "Blobs VS Blocks" in its manifest, but the games list kept the record's old title. A tested
  // main build now carries the manifest title to the record, and the slug (links, `gm publish blobs`) never moves.
  it('takes the title from a tested main build and keeps the slug', async () => {
    const { deps, app } = world();
    deps.sqlite.prepare("UPDATE games SET title = 'Old name' WHERE id = ?").run(ids.game);
    const before = deps.sqlite
      .prepare<[string], { slug: string }>('SELECT slug FROM games WHERE id = ?')
      .get(ids.game)!;
    completeRun(deps);
    const response = await upload(app, archiveOf(builtFiles()));
    expect(response.status).toBe(201);
    const after = deps.sqlite
      .prepare<[string], { title: string; slug: string }>('SELECT title, slug FROM games WHERE id = ?')
      .get(ids.game)!;
    expect(after).toEqual({ title: 'Fixture', slug: before.slug });
  });

  it('leaves the title alone for an untested legacy upload', async () => {
    const { deps, app } = world();
    deps.sqlite.prepare("UPDATE games SET title = 'Old name' WHERE id = ?").run(ids.game);
    completeRun(deps);
    const response = await upload(app, archiveOf(builtFiles()), { 'x-gm-check-id': '' });
    expect(response.status).toBe(201);
    expect(
      deps.sqlite.prepare<[string], { title: string }>('SELECT title FROM games WHERE id = ?').get(ids.game),
    ).toEqual({
      title: 'Old name',
    });
  });
});
