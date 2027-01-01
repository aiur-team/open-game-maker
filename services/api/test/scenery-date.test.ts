import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { readScenerySource } from '../src/scenery/source.js';

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function checkout() {
  const root = mkdtempSync(join(tmpdir(), 'ogm-scenery-date-'));
  roots.push(root);
  const game = join(root, 'games', 'fixture');
  mkdirSync(game, { recursive: true });
  const lock = { version: 1, family: 'chunky-low-poly', pov: 'follow', assets: [] };
  const camera = { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 };
  const scene = { version: 1, items: [], terrain: [], lighting: 'warm-forest', camera };
  writeFileSync(join(game, 'assets.lock.json'), JSON.stringify(lock));
  writeFileSync(join(game, 'scenery.json'), JSON.stringify(scene));
  return root;
}

it("waits for a slow git, and gives no date instead of the checkout's when it takes too long (#5078)", async () => {
  const [slow, stuck] = [checkout(), checkout()];
  const answer = 'sleep 3; echo 2026-11-01T00:00:00Z';
  // The file is the one of HEAD, so its date is the commit's.
  const same = `*' ls-tree '*) printf '100644 blob abc123\\tscenery.json\\n' ;; *' hash-object '*) echo abc123 ;;`;
  writeFileSync(
    join(slow, 'git'),
    `#!/bin/sh\ncase "$*" in *${stuck}*' log '*) exec sleep 60 ;; *' log '*) ${answer} ;; ${same} esac\n`,
    { mode: 0o755 },
  );
  vi.stubEnv('PATH', `${slow}:/usr/bin:/bin`);
  const [late, never] = await Promise.all([slow, stuck].map((root) => readScenerySource(root, 'games/fixture')));
  expect(late!.updatedAt).toBe('2026-11-01T00:00:00.000Z');
  expect(never!.updatedAt).toBeUndefined();
});
