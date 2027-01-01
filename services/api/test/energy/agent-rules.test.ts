import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { AgentRules, DEFAULT_AGENT_RULES } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { seededApp, X } from '../admin-fixture.js';
import { asUser } from '../helpers.js';

async function setup() {
  const { app, deps } = await seededApp();
  const file = join(testTempDir('ogm-agent-rules-'), 'made', 'agent-rules.json');
  deps.registry.agentRulesFile = file;
  mkdirSync(dirname(file));
  writeFileSync(`${file}.launcher`, '');
  const path = '/api/v1/energy/agent-rules';
  const get = (who = X.admin) => app.request(path, { headers: asUser(who.userId) });
  const put = (body: unknown, who = X.admin) =>
    app.request(path, {
      method: 'PUT',
      headers: { ...asUser(who.userId), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { file, get, put };
}
const rules: AgentRules = {
  account_selection: 'headroom',
  priority: ['codex', 'claude'],
  routing: { ...DEFAULT_AGENT_RULES.routing, '1': ['claude:haiku:low', 'codex:terra'] },
};

it('starts with what tasks always ran on, and tells the launcher only once an admin changes something', async () => {
  const { file, get, put } = await setup();
  expect(await (await get()).json()).toEqual(DEFAULT_AGENT_RULES);
  expect(existsSync(file)).toBe(false);
  expect((await put(rules)).status).toBe(200);
  expect(await (await get()).json()).toEqual(rules);
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(rules);
});

it('offers no rules while the launcher does not ask for them', async () => {
  const { file, get, put } = await setup();
  rmSync(`${file}.launcher`);
  expect(await (await get()).json()).toBeNull();
  expect((await put(rules)).status).toBe(503);
  expect(existsSync(file)).toBe(false);
});

it('is for admins alone', async () => {
  const { file, get, put } = await setup();
  for (const who of [X.creator, X.player])
    expect([(await get(who)).status, (await put(rules, who)).status]).toEqual([403, 403]);
  expect(existsSync(file)).toBe(false);
});

it.each([
  ['no agent on', { priority: [] }],
  ['a model of another agent', { routing: { ...rules.routing, '2': ['claude:sol', 'codex:sol'] } }],
  ['a size without a model for an agent', { routing: { ...rules.routing, '2': ['claude:opus'] } }],
  ['a pinned version', { routing: { ...rules.routing, '2': ['claude:opus-5-6', 'codex:sol'] } }],
])('refuses %s', async (_what, change) => {
  const { file, put } = await setup();
  expect((await put({ ...rules, ...change })).status).toBe(400);
  expect(existsSync(file)).toBe(false);
});
