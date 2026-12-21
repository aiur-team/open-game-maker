import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { checkApprovedState } from '../src/approved-state-check.js';
import { readApprovals, scopeApproval } from '../src/approved-decisions.js';
import type { GmContext } from '../src/command.js';
import {
  inventoryFile,
  inventoryGameSlug,
  inventoryPath,
  inventoryRecords,
  withSharedEntries,
} from '../src/decision-inventory.js';
import { tempDir } from './helpers.js';

function fixture() {
  const root = tempDir('overlay-approval-');
  const game = join(root, 'ogm');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const put = (path: string, content: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  const commit = () => {
    git('add', '-A');
    git('commit', '-m', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  put(join(game, 'gm.manifest.json'), '{"id":"fixture"}');
  put(join(root, 'game/room.lua'), 'return {}');
  const manifestHead = commit();
  const decision = {
    id: 'room',
    area: 'Room',
    question: 'Keep this room?',
    why: 'preserve a selected look',
    options: [{ label: 'Approved', media: 'still' }],
    recommendation: 'Approved',
    sources: [],
    ticket: 1,
    status: 'answered' as const,
    answer: 'Keep the room',
    answer_source: 'https://github.com/its-everdred/open-game-maker/issues/1',
    answered_at: '2026-12-17',
    approved_state: {
      screen: 'room',
      head: manifestHead,
      still: `sha256:${'a'.repeat(64)}` as const,
      scenario: 'room',
      viewport: 'phone-portrait' as const,
      paths: ['src'],
      elements: [{ id: 'door', x: 20, y: 12, w: 27, h: 12 }],
    },
  };
  const file = join(game, 'docs/decisions.json');
  put(file, JSON.stringify([decision]));
  put(join(root, 'docs/decisions.json'), JSON.stringify([{ ...decision, id: 'upstream' }]));
  const base = commit();
  return { root, game, decision, file, base, git, put };
}

it('reads only overlay decisions from the root game, using the manifest or preview slug', () => {
  const f = fixture();
  expect(inventoryGameSlug(f.root, f.game)).toBe('fixture');
  expect(inventoryPath(f.root)).toMatchObject({ file: f.file, slug: 'fixture', rootGame: true });
  expect(inventoryPath(f.game).file).toBe(f.file);
  expect(inventoryFile(f.root, 'fixture')).toBe(f.file);
  expect(inventoryRecords(f.root, 'fixture')).toEqual([{ entry: f.decision, path: 'ogm/docs/decisions.json' }]);
  expect(withSharedEntries(f.root, 'fixture', [f.decision])).toEqual([f.decision]);
  expect(readApprovals(f.root, f.root).map(({ id }) => id)).toEqual(['room']);
  expect(readApprovals(f.root, f.game, f.base).map(({ id }) => id)).toEqual(['room']);
  expect(scopeApproval(f.root, f.game, ['game/room.lua'], f.decision)).toBe(true);
  expect(scopeApproval(f.root, f.game, ['ogm/package.json'], f.decision)).toBe(true);
  expect(scopeApproval(f.root, f.game, ['ogm/docs/review.md'], f.decision)).toBe(false);
  const token = `${Buffer.from(JSON.stringify({ game: 'registered' })).toString('base64url')}.signature`;
  f.put(join(f.root, '.gm/context/preview.json'), JSON.stringify({ token }));
  expect(inventoryGameSlug(f.root, f.game)).toBe('registered');
});

it('still finds the base overlay approval when the candidate removes its manifest and inventory', async () => {
  const f = fixture();
  rmSync(join(f.game, 'gm.manifest.json'));
  rmSync(f.file);
  expect(scopeApproval(f.root, f.root, ['ogm/gm.manifest.json'], f.decision)).toBe(true);
  expect(scopeApproval(f.root, f.root, ['game/room.lua'], f.decision, f.base)).toBe(true);
  const capture = vi.fn();
  const result = await checkApprovedState({ cwd: f.root } as GmContext, f.root, { base: f.base }, capture);
  expect(capture).not.toHaveBeenCalled();
  expect(result.problems).toEqual([expect.stringContaining('approval room changed or disappeared')]);
});
