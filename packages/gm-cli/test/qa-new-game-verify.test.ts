import { afterEach, describe, expect, it, vi } from 'vitest';
import { QaDecisionInventoryPendingError } from '../src/qa-new-game-decisions.js';
import { QA_TURNS } from '../src/qa-new-game-steps.js';
import { verifyNewGame } from '../src/qa-new-game-verify.js';

afterEach(() => vi.useRealTimers());

describe('New Game verification', () => {
  it('records the game’s Activity and first editor frame before verifying its private context and decisions', async () => {
    const still = vi.fn<(name: string) => Promise<void>>().mockResolvedValue(undefined);
    const status = { waitFor: vi.fn(), scrollIntoViewIfNeeded: vi.fn(), innerText: vi.fn(async () => 'Building') };
    const job = { locator: vi.fn(() => status) };
    const group = { locator: vi.fn(() => ({ filter: vi.fn(() => job) })) };
    const dialog = {
      getByRole: vi.fn((role: string, options: { name: string }) => {
        if (role === 'group') return group;
        return { click: vi.fn(), name: options.name };
      }),
    };
    const edit = { click: vi.fn(async () => expect(still).toHaveBeenLastCalledWith('progress')) };
    const heading = { waitFor: vi.fn(), getAttribute: vi.fn(async () => 'QA adventure') };
    const cell = { waitFor: vi.fn(), getByRole: vi.fn((role: string) => (role === 'heading' ? heading : edit)) };
    const canvas = { waitFor: vi.fn() };
    const loading = { waitFor: vi.fn() };
    const stage = {
      frameLocator: vi.fn(() => ({ locator: vi.fn(() => ({ first: vi.fn(() => canvas) })) })),
      locator: vi.fn(() => loading),
    };
    const screenError = { isVisible: vi.fn(async () => false) };
    const page = {
      locator: vi.fn((selector: string) => {
        if (selector === '[data-edit-frame]') return stage;
        return selector.startsWith('.screen-error') ? screenError : cell;
      }),
      getByRole: vi.fn((role: string) => (role === 'dialog' ? dialog : { click: vi.fn() })),
      getByText: vi.fn(),
      waitForURL: vi.fn(),
    } as never;
    const inventory = vi.fn(async () => undefined);
    const api = {
      report: vi.fn(async () => ({
        game: { id: 'g_123', slug: 'qa', path: 'games/qa', repoUrl: null, repository: 'example/games', test: true },
        daemon: null,
        tickets: [],
        sessions: [],
        jobs: [{ id: 'j_123', kind: 'new_game', state: 'filed', releasedAt: null, repo: 'example/games', issue: 7 }],
      })),
      context: vi.fn(async () => ({
        request: 'j_123',
        game: { id: 'g_123' },
        parent: { repo: 'example/games', number: 7 },
        messages: QA_TURNS.map((text) => ({ actor: 'creator', text })),
      })),
    };
    const parents = vi.fn(async () => [
      {
        number: 7,
        repo: 'example/games',
        title: 'QA',
        labels: ['request:new-game'],
        body: '## Creation choices\nBrief: QA game\n- Game: g_123\n- Private context reference: j_123',
      },
    ]);
    const verify = (finishedAt = Date.now()) =>
      verifyNewGame(page, 'g_123', 'j_123', 'Example/Games', api, parents, inventory, finishedAt, still);
    await expect(verify()).resolves.toBeUndefined();
    expect(dialog.getByRole).toHaveBeenCalledWith('group', { name: 'QA adventure builds', exact: true });
    expect(group.locator).toHaveBeenCalledWith('.studio-menu-job[data-status]');
    expect(status.waitFor).toHaveBeenCalledWith({ state: 'visible', timeout: 60_000 });
    expect(status.scrollIntoViewIfNeeded).toHaveBeenCalledWith({ timeout: 60_000 });
    expect(canvas.waitFor).toHaveBeenCalledWith({ state: 'visible', timeout: 60_000 });
    expect(loading.waitFor).toHaveBeenCalledWith({ state: 'hidden', timeout: 60_000 });
    expect(still.mock.calls).toEqual([['progress'], ['editor']]);
    expect(inventory).toHaveBeenCalledWith('Example/Games', 'qa');
    loading.waitFor.mockRejectedValueOnce(new Error('editor never showed its first frame'));
    await expect(verify()).rejects.toThrow('editor never showed its first frame');
    parents.mockResolvedValueOnce([{ ...(await parents())[0]!, body: QA_TURNS[0] }]);
    await expect(verify()).rejects.toThrow();

    vi.useFakeTimers();
    inventory.mockClear();
    inventory.mockRejectedValueOnce(new QaDecisionInventoryPendingError('creator choices pending'));
    const ready = expect(verify()).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(30_000);
    await ready;
    expect(inventory).toHaveBeenCalledTimes(2);

    inventory.mockClear();
    inventory.mockRejectedValueOnce(new QaDecisionInventoryPendingError('creator choices pending'));
    const late = expect(verify(Date.now() - 599_000)).rejects.toThrow('creator choices pending');
    await vi.advanceTimersByTimeAsync(1_000);
    await late;
    expect(inventory).toHaveBeenCalledOnce();

    inventory.mockClear();
    inventory.mockRejectedValueOnce(new Error('GitHub request returned 403'));
    await expect(verify()).rejects.toThrow('GitHub request returned 403');
    expect(inventory).toHaveBeenCalledOnce();
  });
});
