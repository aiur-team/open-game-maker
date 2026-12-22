import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { EXIT, type GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/editor.js';

const { checkEditor } = vi.hoisted(() => ({ checkEditor: vi.fn() }));
vi.mock('../src/qa-editor.js', () => ({ checkEditor }));
vi.mock('../src/qa-game-load.js', () => ({ findGame: async () => ({ id: 'g_1', title: 'Cellar' }) }));
vi.mock('../src/qa.js', () => {
  const page = { goto: vi.fn() };
  const context = { addCookies: vi.fn(), newPage: async () => page, close: vi.fn() };
  const browser = { newContext: async () => context };
  return { withGamesCacheBrowser: (_: unknown, run: (one: typeof browser) => unknown) => run(browser) };
});

let envDir: string;
let ctx: GmContext;
const session = (expires: string) =>
  writeFileSync(
    join(envDir, 'qa.env'),
    `OGM_QA_GAME_ID=g_1\nOGM_QA_SESSION_COOKIE_NAME=s\nOGM_QA_SESSION_COOKIE=secret\nOGM_QA_SESSION_EXPIRES=${expires}\n`,
  );
beforeEach(() => {
  envDir = mkdtempSync(join(tmpdir(), 'qa-editor-'));
  writeFileSync(join(envDir, 'web.env'), 'OGM_QA_APP_ORIGIN=http://127.0.0.1:1\n');
  session('2999-01-01T00:00:00Z');
  ctx = { cwd: envDir, env: { OGM_ENV_DIR: envDir }, json: false, out: vi.fn(), err: vi.fn() } as unknown as GmContext;
});
afterEach(() => {
  rmSync(envDir, { recursive: true, force: true });
  vi.resetAllMocks();
});

const result = { title: 'Cellar', rows: [], passed: 3, failed: 0, notCovered: 2 };

it.each([
  [{ ...result }, EXIT.ok],
  [{ ...result, failed: 1 }, EXIT.failed],
  [{ ...result, passed: 0 }, EXIT.failed],
])('exits by what failed and says what was not covered', async (outcome, code) => {
  checkEditor.mockResolvedValue(outcome);
  expect(await command.run(ctx, [], {})).toBe(code);
  expect(ctx.out).toHaveBeenCalledWith(expect.stringContaining('2 not covered'));
});

it('sends a chat message only when asked to, and walks all three sizes', async () => {
  checkEditor.mockResolvedValue(result);
  await command.run(ctx, [], {});
  expect(checkEditor.mock.calls[0]![1]).not.toHaveProperty('prompt');
  expect(checkEditor.mock.calls[0]![1].sizes).toHaveLength(3);
  await command.run(ctx, [], { 'send-chat': true, size: 'phone' });
  expect(checkEditor.mock.calls[1]![1].prompt).toContain('Editor check');
  expect(checkEditor.mock.calls[1]![1].sizes).toHaveLength(1);
});

it('starts nothing with an expired session', async () => {
  session('2020-01-01T00:00:00Z');
  expect(await command.run(ctx, [], {})).toBe(EXIT.timeout);
  expect(checkEditor).not.toHaveBeenCalled();
});
