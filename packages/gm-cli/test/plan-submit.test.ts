import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { GamePlan } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { fakeApp } from './account.fixture.js';
import { gm, tempDir } from './helpers.js';

/* The plan that the reference shows is what an agent will write, so it must be one that works. */
const reference = readFileSync(new URL('../../../docs/reference/cli.md', import.meta.url), 'utf8');
const plan = JSON.parse(/gm plan submit.*?```json\n(.*?)```/su.exec(reference)![1]!) as { tickets: object[] };
const ROUTE = 'POST /api/v1/games/g1/plan';

async function setup() {
  const app = await fakeApp();
  const home = tempDir('gm-plan-submit-');
  const credential = `oga1.agt_01KDN0000000000000000000A1.${'A'.repeat(43)}`;
  app.state.live.add(credential);
  const submit = async (body: unknown, ...argv: string[]) => {
    writeFileSync(join(home, 'plan.json'), JSON.stringify(body));
    const result = await gm(['plan', 'submit', 'star-garden', 'plan.json', ...argv], {
      home,
      cwd: home,
      env: { PATH: '', OGM_AGENT_TOKEN: credential, OGM_APP_ORIGIN: app.origin },
    });
    const sent = app.state.requests
      .filter(({ line }) => line.startsWith('POST'))
      .map(({ line, body }) => ({ line, body }));
    return { code: result.code, text: [...result.out, ...result.err].join('\n'), sent };
  };
  return { app, submit };
}

it('hands in a plan for a game by its short name, and says which tickets its steps have', async () => {
  const { app, submit } = await setup();
  const held = { planId: 'j_1', created: true, steps: [{ key: 'light', issue: 12 }, { key: 'boat' }] };
  app.state.answers[ROUTE] = [201, held];
  const first = await submit(plan);
  expect(first).toMatchObject({ code: 0, sent: [{ line: ROUTE, body: GamePlan.parse(plan) }] });
  expect(first.text).toContain('light  #12\nboat  its ticket follows');
  app.state.answers[ROUTE] = [200, { ...held, created: false }];
  expect((await submit(plan)).text).toContain('nothing changed');
  expect(JSON.parse((await submit(plan, '--json')).text)).toEqual({ ...held, created: false });
});

it('stops at a step that is neither a ticket nor described, and passes on why the app refused', async () => {
  const { app, submit } = await setup();
  const wrong = await submit({ ...plan, tickets: [{ key: 'light', dependsOn: [] }] });
  expect(wrong).toMatchObject({ code: 2, sent: [] });
  expect(wrong.text).toContain('step "light" has no ticket yet');
  app.state.answers[ROUTE] = [400, { error: 'plan_refused', message: '#12 is no ticket of this game' }];
  expect(await submit(plan)).toMatchObject({
    code: 1,
    text: expect.stringContaining('the app refused the plan: plan_refused; #12 is no ticket of this game'),
  });
});
