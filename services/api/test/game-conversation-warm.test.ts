import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { claudeTransport } from '../src/game-conversation/transports.js';
import { createWarmPool } from '../src/game-conversation/warm-pool.js';

describe('the programs that wait for a message', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function pool(free = 8e9) {
    const all: { alive: boolean; stop: ReturnType<typeof vi.fn>; clean: ReturnType<typeof vi.fn> }[] = [];
    const memory = { free };
    const warm = createWarmPool(
      async () => {
        const one = { alive: true, stop: vi.fn(() => void (one.alive = false)), clean: vi.fn(async () => {}) };
        all.push(one);
        return { process: { isAlive: () => one.alive, stop: one.stop, answer: vi.fn() }, clean: one.clean };
      },
      { free: () => memory.free },
    );
    const alive = () => all.filter((one) => one.alive).length;
    return { all, warm, memory, alive };
  }
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it('are one for each person with the editor open, and two at most', async () => {
    const { warm, alive } = pool();
    expect(warm.take()).toBeUndefined();
    warm.expect('one');
    warm.expect('one');
    await settle();
    expect(alive()).toBe(1);
    for (const who of ['two', 'three', 'four']) warm.expect(who);
    await settle();
    expect(alive()).toBe(2);
  });

  // An editor that was closed must not hold 135 MB of a small host for the night.
  it('end when nobody has the editor open any more', async () => {
    const { warm, alive, all } = pool();
    warm.expect('one');
    await vi.advanceTimersByTimeAsync(60_000);
    warm.expect('one');
    await vi.advanceTimersByTimeAsync(80_000);
    expect(alive()).toBe(1);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(alive()).toBe(0);
    expect(all.every(({ clean }) => clean.mock.calls.length === 1)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('do not start while the host is short of memory', async () => {
    const { warm, alive, memory } = pool(1e9);
    warm.expect('one');
    await settle();
    expect(alive()).toBe(0);
    memory.free = 8e9;
    warm.expect('one');
    await settle();
    expect(alive()).toBe(1);
  });

  it('answer once each, and one that ended by itself is not used', async () => {
    const { warm, all, alive } = pool();
    warm.expect('one');
    await settle();
    expect(warm.take()).toBeDefined();
    expect(warm.take()).toBeUndefined();
    warm.refill();
    await settle();
    all.at(-1)!.alive = false;
    expect(warm.take()).toBeUndefined();
    warm.refill();
    await settle();
    expect(warm.take()).toBeDefined();
    expect(alive()).toBe(2);
  });
});

describe('claude with a program ready', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'conversation-warm-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  // It takes a second to start; its answer comes from what it read, so a leftover would show another chat's words.
  it('sends the message to the waiting program, alone, and starts another for the next', async () => {
    const bin = join(dir, 'cli');
    const script = [
      'dir="${0%/*}"; printf "%s\\n" "$@" > "$dir/args.$$"; mv "$dir/args.$$" "$dir/args"; echo start >> "$dir/starts"; read -r line',
      'printf "%s\\n" "$line" >> "$dir/lines"',
      `printf '{"type":"result","is_error":false,"result":"ok %s","total_cost_usd":0.001,"duration_api_ms":5}\\n' $$`,
    ];
    await writeFile(bin, `#!/bin/sh\n${script.join('\n')}\n`);
    await chmod(bin, 0o755);
    const claude = claudeTransport({ kind: 'claude' }, bin);
    const starts = () =>
      readFile(join(dir, 'starts'), 'utf8').then(
        (text) => text.trim().split('\n').length,
        () => 0,
      );
    claude.expect!('one');
    await vi.waitFor(async () => expect(await starts()).toBe(1));
    const first = await claude.run('hello', AbortSignal.timeout(5_000));
    expect(first).toMatchObject({ costUsd: 0.001, modelMs: 5 });
    await vi.waitFor(async () => expect(await starts()).toBe(2));
    const second = await claude.run('again', AbortSignal.timeout(5_000));
    expect(second.text).not.toBe(first.text);
    const lines = (await readFile(join(dir, 'lines'), 'utf8')).trim().split('\n');
    expect(lines.map((line) => JSON.parse(line).message.content[0].text)).toEqual(['hello', 'again']);
    const args = (await readFile(join(dir, 'args'), 'utf8')).split('\n');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args).toEqual(expect.arrayContaining(['--safe-mode', '--strict-mcp-config', '--max-budget-usd']));
    /* The next one starts by itself. `starts` is its last write before it waits, so then the folder can go. */
    await vi.waitFor(async () => expect(await starts()).toBe(3), 5_000);
  });
});
