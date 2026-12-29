import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { fakeApp } from './account.fixture.js';
import { flat, gm, tempDir } from './helpers.js';

const TICKET = '/api/v1/games/g1/tickets/12';
const row = (gameId: string, number: string, rest = {}) => ({
  gameId,
  gameTitle: gameId === 'g1' ? 'Star Garden' : gameId,
  kind: 'ticket',
  number,
  ticket: number,
  title: `Ticket ${number}`,
  state: 'open',
  percent: 0,
  ...rest,
});

/** An agent that is signed in at an app with one game, `star-garden`, and its ticket 12. */
async function signedIn() {
  const { origin, state } = await fakeApp();
  const token = `oga1.agt_01KDN0000000000000000000A1.${'s'.repeat(43)}`;
  state.live.add(token);
  const work = [row('g1', '12'), row('g1', '30', { kind: 'pull', ticket: '12' }), row('g2', '7'), row('g3', '7')];
  state.answers['GET /api/v1/me/open-work'] = [200, { work: [...work, row('core', '9')], stale: false }];
  const cwd = tempDir('gm-outside-');
  const agent = async (...argv: string[]) => {
    const env = { PATH: '', OGM_AGENT_TOKEN: token, OGM_APP_ORIGIN: origin };
    const result = await gm(argv, { cwd, home: cwd, env });
    return { ...result, text: [...result.out, ...result.err].join('\n') };
  };
  const bodies = (line: string) =>
    state.sent.filter((sent) => sent.line === line).map(({ bytes }) => JSON.parse(bytes.toString('utf8')) as unknown);
  return { routes: state.answers, sent: state.sent, bodies, agent, cwd };
}

it('lists, reads, claims, updates and finishes a ticket as the signed-in user', async () => {
  const { agent, routes, bodies } = await signedIn();
  const list = await agent('work', 'list');
  expect(list.out[0]).toBe('#12  open 0%  Star Garden: Ticket 12');
  /* A pull request is work on a ticket, not one. */
  expect(list.text).not.toContain('#30');
  expect((await agent('work', 'list', '--game', 'star-garden')).out).toHaveLength(1);

  routes[`GET ${TICKET}/detail`] = [
    200,
    {
      title: 'Higher jump',
      status: 'queued',
      summary: null,
      issueUrl: null,
      plan: { included: ['The jump'], excluded: [], acceptance: ['It clears two blocks'] },
    },
  ];
  routes[`GET ${TICKET}/conversation?limit=10`] = [
    200,
    {
      messages: [
        { text: 'Make it\n\u001b[2Jfloaty', at: '2026-12-29T10:00:00.000Z', actor: 'creator' },
        { text: 'On it', at: '2026-12-29T10:05:00.000Z' },
      ],
    },
  ];
  const read = await agent('work', 'read', '12');
  expect(read.out).toEqual([
    '#12 Higher jump  (queued)',
    'included: The jump',
    'done when: It clears two blocks',
    '2026-12-29T10:00 the creator:',
    '  Make it',
    '  [2Jfloaty',
    '2026-12-29T10:05',
    '  On it',
  ]);

  routes[`POST ${TICKET}/claim`] = [200, { status: 'claimed' }];
  expect((await agent('work', 'claim', '#12')).out).toEqual(['#12 is yours; next: gm work start 12']);
  const named = await agent('work', 'claim', '12', '--game', 'star-garden');
  expect(named.out).toEqual(['#12 is yours; next: gm work start 12 --game star-garden']);
  routes[`POST ${TICKET}/progress`] = [200, {}];
  expect((await agent('work', 'update', '12', '--percent', '40', '--reason', 'It jumps')).code).toBe(0);
  expect(bodies(`POST ${TICKET}/progress`)).toEqual([{ percent: 40, reason: 'It jumps' }]);
  expect((await agent('work', 'update', '12', '--percent', '140', '--reason', 'x')).code).toBe(2);
  routes[`POST ${TICKET}/finish`] = [200, { status: 'finished' }];
  expect((await agent('work', 'finish', '12', '--game', 'star-garden')).out).toEqual(['#12 is done']);
});

it('leads from gm help to every command for tickets, chats and reviews', async () => {
  const { agent } = await signedIn();
  const help = (await agent('help')).text;
  for (const name of ['inbox', 'work list', 'chat read', 'review ask', 'gm work, gm chat and gm review'])
    expect(help).toContain(name);
  expect((await agent('work')).text).toMatch(/work claim .*work finish .*work start .*work update /su);
});

it('says what to do when a ticket cannot be taken or is not clear', async () => {
  const { agent, routes } = await signedIn();
  routes[`POST ${TICKET}/claim`] = [409, { error: 'ticket_taken' }];
  expect(await agent('work', 'claim', '12')).toMatchObject({ code: 1, text: expect.stringMatching(/somebody else/u) });
  expect(await agent('work', 'claim', '7')).toMatchObject({
    code: 2,
    text: expect.stringMatching(/two games.*--game/u),
  });
  expect(await agent('work', 'claim', '9')).toMatchObject({
    code: 2,
    text: expect.stringMatching(/no open ticket #9/u),
  });
  expect((await agent('work', 'claim', '12', '--game', 'other')).text).toMatch(/no game other.*gm whoami/u);
});

it("starts a ticket with the same text as gm skills preload for the ticket's labels", async () => {
  const { agent, routes } = await signedIn();
  const labels = ['area:play', 'role:combat'];
  routes[`GET ${TICKET}/labels`] = [200, { ticket: '12', title: 'x', labels: ['game:star-garden', ...labels] }];
  const started = await agent('work', 'start', '12');
  const preloaded = await agent('skills', 'preload', '--labels', labels.join(','));
  expect(started.code).toBe(0);
  expect(started.out[0]).toMatch(/^Skills preloaded for #12 \(area:play role:combat\): gm-core@.* gm-combat@/u);
  expect(started.out.slice(1)).toEqual(preloaded.out.slice(1));
});

it("reads and writes a game's chat, and writes to a ticket", async () => {
  const { agent, routes, bodies } = await signedIn();
  const chat = '/api/v1/games/g1/conversation/messages?branch=main';
  const turn = { message: 'What is left?', sentAt: '2026-12-29T10:00:00.000Z', reply: 'The boss.' };
  routes[`GET ${chat}`] = [200, { messages: [turn, { ...turn, message: 'And now?', reply: null }] }];
  expect((await agent('chat', 'read', 'star-garden')).out).toEqual([
    '2026-12-29T10:00',
    '  you: What is left?',
    '  agent: The boss.',
    '2026-12-29T10:00',
    '  you: And now?',
  ]);
  const last = await agent('chat', 'read', 'star-garden', '--limit', '1');
  expect(last.out).toHaveLength(2);
  expect(last.err).toEqual(['+1 older  (--limit 2)']);
  routes[`POST ${chat}`] = [200, turn];
  expect((await agent('chat', 'send', 'star-garden', 'What is left?')).out).toEqual(['The boss.']);
  expect(bodies(`POST ${chat}`)).toEqual([{ requestId: expect.any(String), message: 'What is left?' }]);
  routes[`POST ${TICKET}/conversation`] = [200, { status: 'sent' }];
  expect((await agent('chat', 'send', 'star-garden', 'Higher', '--ticket', '12')).out).toEqual(['sent to #12']);
  expect(bodies(`POST ${TICKET}/conversation`)).toEqual([{ id: expect.any(String), text: 'Higher' }]);
});

it('asks for a review with pictures and gets the answer', async () => {
  const { agent, routes, sent, bodies, cwd } = await signedIn();
  const png = await flat('#335');
  writeFileSync(join(cwd, 'a.png'), png);
  routes[`POST ${TICKET}/conversation/uploads`] = [201, { id: 'a_1' }];
  routes[`POST ${TICKET}/reviews`] = [201, { id: 'dec_0123456789abcdef' }];
  const ask = (...options: string[]) =>
    agent('review', 'ask', '12', '--question', 'Which look?', ...options.flatMap((option) => ['--option', option]));
  const asked = await ask('Dusk=a.png', 'Size = big=a.png');
  expect(asked.text).toContain('gm review answer 12 dec_0123456789abcdef --wait 600');
  /* One file is sent once, as it is. */
  const uploads = sent.filter(({ line }) => line.endsWith('/uploads'));
  expect(uploads.map(({ type }) => type)).toEqual(['image/png']);
  expect(uploads[0]!.bytes.equals(png)).toBe(true);
  expect(bodies(`POST ${TICKET}/reviews`)).toMatchObject([
    {
      question: 'Which look?',
      options: [
        { label: 'Dusk', picture: 'a_1' },
        { label: 'Size = big', picture: 'a_1' },
      ],
    },
  ]);
  for (const [options, says] of [
    [['Dusk=a.png', 'Dawn'], /no picture/u],
    [['Dusk=a.png', 'Dawn=missing.png'], /there is no picture/u],
    [['Dusk'], /2 to 12/u],
  ] as const)
    expect(await ask(...options)).toMatchObject({ code: 2, text: expect.stringMatching(says) });
  expect(sent.filter(({ line }) => line.endsWith('/uploads'))).toHaveLength(1);

  const id = 'dec_0123456789abcdef';
  const answer = () => agent('review', 'answer', '12', id);
  const state = (body: object) => (routes[`GET ${TICKET}/reviews/${id}`] = [200, { id, ...body }]);
  state({ status: 'open' });
  expect(await answer()).toMatchObject({ code: 3, out: ['no answer yet'] });
  state({ status: 'dismissed' });
  expect((await answer()).code).toBe(4);
  state({ status: 'answered', answer: { option: '1', label: 'Dusk', text: 'Liked Dusk\nDisliked Dawn: Too pale' } });
  expect(await answer()).toMatchObject({
    code: 0,
    out: ['the owner chose 1, Dusk', 'Liked Dusk', 'Disliked Dawn: Too pale'],
  });
});

it('shows the notifications without reading them for the person', async () => {
  const { agent, routes, sent } = await signedIn();
  const notice = { id: 'n1', createdAt: '2026-12-29T10:00:00.000Z', title: 'Build done', body: 'Star Garden' };
  routes['GET /api/v1/notifications?limit=10&unread=1'] = [200, [notice]];
  expect((await agent('inbox')).out).toEqual(['n1  2026-12-29T10:00  Build done: Star Garden']);
  expect(sent.every(({ line }) => line.startsWith('GET '))).toBe(true);
  routes['GET /api/v1/notifications?limit=10'] = [200, []];
  expect((await agent('inbox', '--all')).out).toEqual(['nothing new']);
  routes['POST /api/v1/notifications/n1/read'] = [204];
  expect((await agent('inbox', '--read', 'n1')).out).toEqual(['marked as read']);
});
