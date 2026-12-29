import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { AgreedScope, ScopeChoices } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { fakeApp } from './account.fixture.js';
import { gm, tempDir } from './helpers.js';

const DRAFT = 'gd_88000000-0000-4000-8000-000000000001';
/* The files the skill shows are the files an agent will write, so they must be the ones that work. */
const [choices, plan] = [
  ...readFileSync(new URL('../../../skills/gm-new-game/references/hand-in.md', import.meta.url), 'utf8').matchAll(
    /```json\n(.*?)```/gsu,
  ),
].map((match) => JSON.parse(match[1]!) as Record<string, unknown>);

async function setup({ signedIn = true } = {}) {
  const app = await fakeApp();
  const home = tempDir('gm-new-submit-');
  const credential = `oga1.agt_01KDN0000000000000000000A1.${'A'.repeat(43)}`;
  if (signedIn) app.state.live.add(credential);
  app.state.answers = {
    'POST /api/v1/game-drafts': [201, { draftId: DRAFT, status: 'agreed' }],
    [`POST /api/v1/game-drafts/${DRAFT}/plan`]: [200, { draftId: DRAFT }],
    'POST /api/v1/games': [201, { id: 'g_1', slug: 'fox-workshop' }],
    'POST /api/v1/games/g_1/resume': [200, {}],
  };
  const file = join(home, 'plan.json');
  const write = (value: unknown) => writeFileSync(file, JSON.stringify(value));
  write(plan);
  writeFileSync(join(home, 'choices.json'), JSON.stringify(choices));
  const submit = async (...argv: string[]) => {
    app.state.requests.length = 0;
    const result = await gm(['new', 'submit', 'plan.json', ...argv], {
      home,
      cwd: home,
      env: { PATH: '', ...(signedIn ? { OGM_AGENT_TOKEN: credential, OGM_APP_ORIGIN: app.origin } : {}) },
    });
    const sent = app.state.requests.map(({ line, body }) => ({ line, body }));
    return { code: result.code, text: [...result.out, ...result.err].join('\n'), sent };
  };
  return { app, submit, write, held: () => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> };
}

it('hands in a plan, then a revision of it to the same game', async () => {
  const { submit, write, held } = await setup();
  const { revision: _revision, ...agreed } = plan!;
  const first = await submit('--choices', 'choices.json');
  expect(first).toMatchObject({ code: 0 });
  expect(first.sent).toEqual([
    { line: 'POST /api/v1/game-drafts', body: { choices: ScopeChoices.parse(choices), plan: agreed } },
    {
      line: 'POST /api/v1/games',
      body: { title: 'Fox Workshop', repoVisibility: 'private', draftId: DRAFT, draftRevision: 1 },
    },
    { line: 'POST /api/v1/games/g_1/resume', body: undefined },
  ]);
  expect(AgreedScope.parse(held())).toMatchObject({ session_id: DRAFT, revision: 1 });

  const next = { ...held(), revision: 2, summary: 'Two foxes.' };
  write(next);
  const second = await submit('--json');
  expect(JSON.parse(second.text)).toEqual({ draftId: DRAFT, revision: 2, gameId: 'g_1', slug: 'fox-workshop' });
  expect(second.sent[0]).toEqual({ line: `POST /api/v1/game-drafts/${DRAFT}/plan`, body: next });
  expect(second.sent[1]!.body).toMatchObject({ draftRevision: 2 });
});

it('passes on why the app refused, and stops there', async () => {
  const { app, submit, held } = await setup();
  const refuse = (status: number, body: unknown) => (app.state.answers['POST /api/v1/game-drafts'] = [status, body]);
  refuse(400, { error: 'plan_refused', message: 'unknown plan ticket dependency T9' });
  const refused = await submit('--choices', 'choices.json');
  expect(refused.code).toBe(1);
  expect(refused.text).toContain('the app refused the plan: plan_refused; unknown plan ticket dependency T9');
  expect(refused.sent).toHaveLength(1);
  expect(held()).not.toHaveProperty('session_id');

  refuse(402, { error: 'energy_limit_reached', window: 'week', resetsAt: '2027-01-04T00:00:00.000Z' });
  expect((await submit('--choices', 'choices.json')).text).toContain(
    'energy_limit_reached; the limit of this week is reached; it resets at 2027-01-04T00:00:00.000Z',
  );
});

it('says what is wrong with a file, or that nobody is signed in, before it asks the app', async () => {
  const { submit, write } = await setup();
  expect(await submit()).toMatchObject({ code: 2, sent: [] });
  write({ ...plan, tickets: [] });
  const invalid = await submit('--choices', 'choices.json');
  expect(invalid).toMatchObject({ code: 2, sent: [] });
  expect(invalid.text).toContain('tickets');

  const stranger = await setup({ signedIn: false });
  const unknown = await stranger.submit('--choices', 'choices.json');
  expect(unknown.code).not.toBe(0);
  expect(unknown.text).toContain('gm login');
});
