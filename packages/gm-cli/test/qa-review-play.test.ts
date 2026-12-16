import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import type { GmContext } from '../src/command.js';

const checkReviewPlay = vi.hoisted(() => vi.fn());
const release = vi.hoisted(() => vi.fn());
const execFile = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile }));
vi.mock('@ogm/gm-verify', () => ({
  checkReviewPlay,
  acquireSlot: async () => ({ release }),
  pageExceededMemory: async () => false,
}));
import { command } from '../src/commands/qa/review-play.js';

beforeEach(() => vi.resetAllMocks());

it('passes the exact scenario and storage state to the WebKit checker and reports its failure', async () => {
  const url = 'https://app.example.test/live/game/12?scenario=one';
  const out = vi.fn();
  checkReviewPlay.mockResolvedValue({ url, browser: 'webkit', verdict: 'fail', reason: 'WebKit tab crash' });
  const ctx = { json: true, out, fields: null, config: {} } as unknown as GmContext;
  expect(await command.run(ctx, [url], { 'storage-state': 'qa.json' })).not.toBe(0);
  expect(checkReviewPlay).toHaveBeenCalledWith(url, 'qa.json');
  expect(release).toHaveBeenCalledOnce();
  expect(JSON.parse(out.mock.calls[0]![0])).toMatchObject({ verdict: 'fail', reason: 'WebKit tab crash' });
});

it('prints the unchecked scenario note with a pass', async () => {
  const out = vi.fn();
  checkReviewPlay.mockResolvedValue({
    verdict: 'pass',
    scenarioUnchecked: 'scenario unchecked: the build declares no scenarios',
  });
  const ctx = { json: false, out, fields: null, config: {} } as unknown as GmContext;
  expect(await command.run(ctx, ['https://app.example.test/play/old?scenario=one'], {})).toBe(0);
  expect(out.mock.calls.map(([line]) => line)).toEqual([
    'pass: iPhone WebKit survived 60 seconds',
    'scenario unchecked: the build declares no scenarios',
  ]);
});

it('requires the QA role without renewing credentials on a different origin', async () => {
  const ctx = qaContext();
  const otherOrigin = 'https://preview.example.test:8445/g/game/play';
  checkReviewPlay.mockResolvedValue({ verdict: 'fail', failure: 'qa_role_required', reason: 'wrong role' });
  expect(await command.run(ctx, [otherOrigin], { 'storage-state': 'qa.json', 'require-qa': true })).not.toBe(0);
  expect(checkReviewPlay).toHaveBeenCalledWith(otherOrigin, 'qa.json', undefined, {
    requireQa: true,
  });
  expect(execFile).not.toHaveBeenCalled();
  expect(ctx.out).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('qa_role_required'));
});

it('requires a signed-in session for live review links', async () => {
  const ctx = qaContext();
  checkReviewPlay.mockResolvedValue({ verdict: 'fail', failure: 'session_expired', reason: 'expired' });
  const live = `${origin}/live/game/42`;
  expect(await command.run(ctx, [live], { 'storage-state': defaultState, 'require-session': true })).not.toBe(0);
  expect(checkReviewPlay).toHaveBeenCalledWith(live, defaultState, undefined, { requireSession: true });
  expect(execFile).not.toHaveBeenCalled();
});

const preview = 'https://preview.example.test:8444/g/game/review-play-test?preview=12&build=draft';
const origin = new URL(preview).origin;
const home = '/qa-user';
const defaultState = join(home, '.config', 'ogm', 'qa', 'storage.json');
const qaContext = (qaHome = home) =>
  ({
    cwd: qaHome,
    home: qaHome,
    env: { OGM_QA_APP_ORIGIN: origin },
    config: {},
    json: true,
    out: vi.fn(),
    err: vi.fn(),
  }) as unknown as GmContext;

it.each([
  ['session_expired', { 'storage-state': 'qa.json', 'require-qa': true }],
  ['session_expired', { 'storage-state': defaultState }],
  ['session_expired', { 'storage-state': defaultState, 'require-qa': true }],
  ['session_missing', { 'require-qa': true }],
  ['qa_role_required', { 'storage-state': 'qa.json', 'require-qa': true }],
] as const)('re-signs in once using private temporary storage for %s (%j)', async (failure, flags) => {
  const sharedDefault = 'storage-state' in flags && flags['storage-state'] === defaultState;
  const ctx = qaContext(sharedDefault ? testTempDir('gm-cli-') : home);
  const storage = sharedDefault ? join(ctx.home!, '.config', 'ogm', 'qa', 'storage.json') : undefined;
  if (storage) {
    mkdirSync(dirname(storage), { recursive: true });
    writeFileSync(storage, 'existing default state', { mode: 0o600 });
  }
  let refreshedState = '';
  execFile.mockImplementationOnce((node, args: string[], _options, callback) => {
    expect(node).toBe(process.execPath);
    expect(args[0]).toMatch(/\/ops\/bin\/ogm-qa-signin$/u);
    expect(args.slice(1, -1)).toEqual(['--role', 'qa', '--origin', origin, '--out']);
    refreshedState = args.at(-1)!;
    expect(statSync(dirname(refreshedState)).mode & 0o777).toBe(0o700);
    writeFileSync(refreshedState, '{}', { mode: 0o600 });
    callback(null);
  });
  checkReviewPlay.mockResolvedValueOnce({ verdict: 'fail', failure }).mockImplementationOnce(async (_, state) => {
    expect(state).toBe(refreshedState);
    expect(existsSync(state)).toBe(true);
    return { verdict: 'pass', sessionRole: 'qa' };
  });

  expect(await command.run(ctx, [preview], storage ? { ...flags, 'storage-state': storage } : flags)).toBe(0);
  expect(checkReviewPlay).toHaveBeenCalledTimes(2);
  expect(checkReviewPlay).toHaveBeenLastCalledWith(preview, refreshedState, undefined, { requireQa: true });
  expect(execFile).toHaveBeenCalledOnce();
  expect(existsSync(dirname(refreshedState))).toBe(false);
  if (storage) expect(readFileSync(storage, 'utf8')).toBe('existing default state');
  expect(release).toHaveBeenCalledOnce();
  expect(ctx.out).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ verdict: 'pass', sessionRole: 'qa' }));
});

it('atomically saves refreshed QA state for subsequent checks with an explicit custom file', async () => {
  const parent = testTempDir('gm-cli-');
  chmodSync(parent, 0o750);
  const customState = join(parent, 'qa-state.json');
  writeFileSync(customState, 'old state', { mode: 0o640 });
  let staged = '';
  execFile.mockImplementationOnce((_, args: string[], _options, callback) => {
    staged = args.at(-1)!;
    writeFileSync(staged, 'new state', { mode: 0o600 });
    callback(null);
  });
  const passed = { verdict: 'pass', sessionRole: 'qa' };
  checkReviewPlay.mockResolvedValueOnce({ verdict: 'fail', failure: 'session_expired' }).mockImplementationOnce(() => {
    expect(readFileSync(customState, 'utf8')).toBe('old state');
    expect(readFileSync(staged, 'utf8')).toBe('new state');
    return passed;
  });
  const flags = { 'storage-state': customState, 'require-qa': true };

  expect(await command.run(qaContext(), [preview], flags)).toBe(0);
  expect(dirname(dirname(staged))).toBe(parent);
  expect(readFileSync(customState, 'utf8')).toBe('new state');
  expect(statSync(customState).mode & 0o777).toBe(0o600);
  expect(statSync(parent).mode & 0o777).toBe(0o750);
  expect(existsSync(dirname(staged))).toBe(false);

  checkReviewPlay.mockResolvedValueOnce(passed);
  expect(await command.run(qaContext(), [preview], flags)).toBe(0);
  expect(execFile).toHaveBeenCalledOnce();
});

it('preserves custom state when sign-in fails after writing staged storage', async () => {
  const parent = testTempDir('gm-cli-');
  const customState = join(parent, 'qa-state.json');
  writeFileSync(customState, 'old state', { mode: 0o600 });
  let staged = '';
  execFile.mockImplementationOnce((_, args: string[], _options, callback) => {
    staged = args.at(-1)!;
    writeFileSync(staged, 'partial state', { mode: 0o600 });
    callback(new Error('sign-in refused'));
  });
  checkReviewPlay.mockResolvedValueOnce({ verdict: 'fail', failure: 'session_expired' });
  const ctx = qaContext();

  expect(await command.run(ctx, [preview], { 'storage-state': customState, 'require-qa': true })).toBe(1);
  expect(dirname(dirname(staged))).toBe(parent);
  expect(readFileSync(customState, 'utf8')).toBe('old state');
  expect(existsSync(dirname(staged))).toBe(false);
  expect(checkReviewPlay).toHaveBeenCalledOnce();
  expect(ctx.err).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('could not renew'));
});

it('keeps a valid editor state for a following live check when a preview needs QA', async () => {
  const state = join(testTempDir('gm-cli-'), 'review-and-live.json');
  writeFileSync(state, 'valid editor state', { mode: 0o600 });
  execFile.mockImplementationOnce((_, args: string[], _options, callback) => {
    writeFileSync(args.at(-1)!, 'fresh QA state', { mode: 0o600 });
    callback(null);
  });
  checkReviewPlay
    .mockResolvedValueOnce({ verdict: 'fail', failure: 'qa_role_required' })
    .mockResolvedValueOnce({ verdict: 'pass', sessionRole: 'qa' });

  expect(await command.run(qaContext(), [preview], { 'storage-state': state, 'require-qa': true })).toBe(0);
  expect(readFileSync(state, 'utf8')).toBe('valid editor state');
});

it('reports the final failure when the refreshed session also expires', async () => {
  const ctx = qaContext();
  const expired = { verdict: 'fail', failure: 'session_expired' };
  checkReviewPlay.mockResolvedValue(expired);
  execFile.mockImplementation((_, __, ___, callback) => callback(null));

  expect(await command.run(ctx, [preview], { 'require-qa': true })).toBe(1);
  expect(checkReviewPlay).toHaveBeenCalledTimes(2);
  expect(execFile).toHaveBeenCalledOnce();
  expect(ctx.out).toHaveBeenCalledExactlyOnceWith(JSON.stringify(expired));
});
