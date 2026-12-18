import { describe, expect, it, vi } from 'vitest';

import {
  decisionInventoryFailure,
  QaDecisionInventoryPendingError,
  readNewGameDecisionInventory,
} from '../src/qa-new-game-decisions.js';
import { QaGitHubError } from '../src/qa-new-game-gh-request.js';

function inventory(size = 15, asked = 5, areas = 5) {
  return Array.from({ length: size }, (_, index) => ({
    id: `decision-${index}`,
    command_id: index < asked ? `cp_0${String(index).padStart(25, '0')}` : null,
    area: `Area ${index % areas}`,
    question: `Which sample ${index}?`,
    why: 'This changes what the creator sees and plays.',
    options: [
      { label: 'Forest', media: 'media/forest.png' },
      { label: 'Coast', media: 'media/coast.png' },
    ],
    recommendation: 'Forest: it matches the agreed direction.',
    sources: ['Summarized creation choices'],
    ticket: null,
    status: index < asked ? 'asked' : 'open',
    answer: null,
    answered_at: null,
  }));
}

describe('New Game decision inventory QA', () => {
  it('requires a substantial inventory, broad coverage, and five raised media-backed decisions', () => {
    expect(decisionInventoryFailure(inventory())).toBeNull();
    expect(decisionInventoryFailure(inventory(14))).toContain('fewer than 15');
    expect(decisionInventoryFailure(inventory(15, 5, 4))).toContain('fewer than five areas');
    expect(decisionInventoryFailure(inventory(15, 4))).toContain('not raised five');
  });

  it('requires five distinct command receipts for the asked media-backed decisions', () => {
    const missing = inventory();
    missing[0]!.command_id = null;
    expect(decisionInventoryFailure(missing)).toContain('not raised five');

    const duplicate = inventory();
    duplicate[0]!.command_id = duplicate[1]!.command_id;
    expect(decisionInventoryFailure(duplicate)).toContain('not raised five');
  });

  it('rejects engineering choices from the creator inventory', () => {
    const decisions = inventory();
    decisions[0]!.question = 'Which game engine should the builder use?';
    expect(decisionInventoryFailure(decisions)).toContain('engineering-level choice');
  });

  it('reads and validates the inventory from the created game branch', async () => {
    const value = inventory();
    const request = vi.fn(async (_method: string, path: string) => {
      expect(path).toBe('/repos/example/games/contents/games/qa/docs/decisions.json?ref=game%2Fqa');
      return { encoding: 'base64', content: Buffer.from(JSON.stringify(value)).toString('base64') };
    });

    await expect(readNewGameDecisionInventory('example/games', 'qa', request)).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledOnce();
  });

  it('falls back to the root inventory only when the local file is missing', async () => {
    const request = vi.fn(async (_method: string, path: string) => {
      if (path.includes('/contents/games/')) throw new QaGitHubError(404);
      expect(path).toContain('/contents/docs/qa/decisions.json');
      return { encoding: 'base64', content: Buffer.from(JSON.stringify(inventory())).toString('base64') };
    });
    await expect(readNewGameDecisionInventory('example/games', 'qa', request)).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not mask errors reading the local inventory', async () => {
    const request = vi.fn(async (_method: string, path: string) => {
      expect(path).toBe('/repos/example/games/contents/games/qa/docs/decisions.json?ref=game%2Fqa');
      throw new QaGitHubError(403);
    });
    await expect(readNewGameDecisionInventory('example/games', 'qa', request)).rejects.toThrow(
      'GitHub request returned 403',
    );
    expect(request).toHaveBeenCalledOnce();
  });

  it('fails closed when the inventory file is absent', async () => {
    const request = vi.fn(async () => ({ encoding: 'base64', content: '' }));
    await expect(readNewGameDecisionInventory('example/games', 'qa', request)).rejects.toThrow(
      'New Game decision inventory is missing',
    );
  });

  it('marks a missing branch or unfinished media queue as pending', async () => {
    const missing = vi.fn(async () => {
      throw new QaGitHubError(404);
    });
    const unfinished = vi.fn(async () => ({
      encoding: 'base64',
      content: Buffer.from(JSON.stringify(inventory(15, 4))).toString('base64'),
    }));
    await expect(readNewGameDecisionInventory('example/games', 'qa', missing)).rejects.toBeInstanceOf(
      QaDecisionInventoryPendingError,
    );
    await expect(readNewGameDecisionInventory('example/games', 'qa', unfinished)).rejects.toBeInstanceOf(
      QaDecisionInventoryPendingError,
    );
  });
});
