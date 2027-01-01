import { expect, it } from 'vitest';

import { AgentRules, DEFAULT_AGENT_RULES, formatRoute, parseRoute } from '../src/agent-rules.js';

it('writes a route in the words aiur reads, and reads it back', () => {
  for (const text of ['claude:opus', 'claude:sonnet:low', 'codex:sol:max'])
    expect(formatRoute(parseRoute(text)!)).toBe(text);
  expect(parseRoute('codex:opus')).toBeNull();
  expect(parseRoute('claude:opus-5-6')).toBeNull();
  expect(parseRoute('claude:opus:huge')).toBeNull();
});

it('refuses rules that leave a new task without an agent or a model', () => {
  const ok = (change: object) => AgentRules.safeParse({ ...DEFAULT_AGENT_RULES, ...change }).success;
  expect(ok({})).toBe(true);
  expect(ok({ priority: [] })).toBe(false);
  expect(ok({ priority: ['claude', 'claude'] })).toBe(false);
  expect(ok({ routing: { ...DEFAULT_AGENT_RULES.routing, '3': ['claude:opus'] } })).toBe(false);
});
