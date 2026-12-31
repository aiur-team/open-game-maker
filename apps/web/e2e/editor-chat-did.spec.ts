import { expect, test } from '@playwright/test';

import { outlines } from '../../../packages/contracts/test/editor-outlines';
import { job as fixture } from './support/build-chat-fixtures';
import { openShell } from './support/editor-shell';

// #4480: the chat changes a setting of the running game at once, says so, and one press takes it back.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: true });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');

const kinds = ['Scout', 'Chief'].map((label) => ({
  id: label.toLowerCase(),
  label: `Goblin ${label}`,
  group: 'enemy',
}));
const looks = {
  ...{ id: 'look.things', label: 'Colours', scope: 'global', path: '/globals/look.things', default: {} },
  widget: { kind: 'looks', kinds },
};
const headers = { 'x-ogm-user-id': 'u1' };
const dragon = { ...fixture, id: 'j_1', gameId: 'game', plan: { ...fixture.plan, title: 'Gate dragon' } };
const shield = { control: 'boss.shield', label: 'Shield window', from: 2 };
const work = { proposal: { kind: 'feature', complexity: 2, plan: dragon.plan }, jobId: dragon.id };
/** What the server makes of each message. */
const answers: Record<string, object> = {
  'Shield a bit longer': { reply: 'A bit longer.', change: [{ ...shield, times: 1.15 }] },
  'How long is the shield?': { reply: 'Two seconds.' },
  'A shield of a minute': { reply: 'As long as this game allows.', change: [{ ...shield, to: 60 }] },
  'All enemies blue, the chief red, and fewer of them': {
    reply: 'Blue, with a red chief.',
    change: [
      { control: 'look.things@group:enemy', label: 'All enemies', from: 'own', to: '#2f6bff' },
      { control: 'look.things@kind:chief', label: 'Goblin Chief', from: 'own', to: '#d03030' },
      { control: 'enemies.quickspawn', label: 'Quick spawn', from: 3, to: 2 },
    ],
  },
  'Even longer': { reply: 'Longer.', change: [{ ...shield, from: 5, times: 1.5 }] },
  'More damage, and a dragon at the gate': {
    ...{ reply: 'More damage now. The dragon takes a while.', ...work },
    change: [{ control: 'combat.damage', label: 'Damage', from: 1, times: 1.5 }],
  },
};

for (const size of [
  { width: 1180, height: 820 },
  { width: 844, height: 390 },
  { width: 390, height: 844 },
]) {
  test(`a setting changes at once and back at ${size.width}x${size.height}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    const reports: unknown[] = [];
    let seq = 0;
    const controls = outlines['Goblin Cellar'].controls.map((control) =>
      control.id === 'enemies.quickspawn' ? { ...control, applies: 'next', next: 'Next floor' } : control,
    );
    const api = await openShell(page, 'Goblin Cellar', {
      manifest: { controls: [...controls, looks] },
      routes: async () => {
        await page.route(`**/api/v1/jobs/${dragon.id}`, (route) => route.fulfill({ headers, json: dragon }));
        await page.route('**/api/v1/games/game/conversation/messages**', (route, request) => {
          if (request.method() !== 'POST')
            return route.fulfill({ headers, json: { messages: [], nextAfter: 0, takes: ['context', 'changes'] } });
          const body = request.postDataJSON() as { requestId: string; message: string; changes?: true };
          if (request.url().includes('/change')) {
            reports.push(body);
            return route.fulfill({ headers, json: {} });
          }
          expect(body.changes).toBe(true);
          const at = new Date().toISOString();
          const turn = { id: `turn_${++seq}`, seq, sentAt: at, repliedAt: at, attachments: [], admissionError: null };
          const none = { stopJobId: null, proposal: null, jobId: null, change: null, changed: null };
          return route.fulfill({ headers, json: { ...body, ...turn, ...none, ...answers[body.message] } });
        });
      },
    });
    const chat = page.locator('#edit-chat');
    const box = page.locator('aiur-composer textarea').filter({ visible: true });
    const say = async (words: string) => {
      await box.fill(words);
      await box.press('Enter');
      await expect(chat.getByText((answers[words] as { reply: string }).reply, { exact: true })).toBeVisible();
    };
    const undo = chat.getByRole('button', { name: 'Undo', exact: true });
    const still = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    const values = () => api.transactions.flatMap(({ commands }) => commands.map((command) => command.op));

    await say('Shield a bit longer');
    await expect(chat.getByText('Shield window 2 → 2.5 s')).toBeVisible();
    await expect(undo).toBeInViewport({ ratio: 1 });
    expect((await undo.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await still('changed');
    await undo.click();
    await expect(chat.getByText('Undone')).toBeVisible();
    await expect(chat.getByRole('button', { name: 'Make it a task' })).toBeInViewport({ ratio: 1 });
    await still('undone');

    await say('How long is the shield?');
    await say('A shield of a minute');
    await expect(chat.getByText('Shield window 2 → 5 s')).toBeVisible();
    await say('Even longer');
    await expect(chat.getByText('Shield window is already 5 s')).toBeVisible();
    await still('at-end');

    await say('More damage, and a dragon at the gate');
    await expect(chat.getByText('Damage 1 → 1.5 ×')).toBeVisible();
    await expect(chat.getByRole('button', { name: /This needs building\. Started: Gate dragon/ })).toBeVisible();
    await still('two');
    /* The older of the two changes goes, and the later one stays. */
    await undo.first().click();
    await expect(undo).toHaveCount(1);
    await expect(chat.getByText('Damage 1 → 1.5 ×')).toBeVisible();
    await expect.poll(values).toEqual(['set', 'reset', 'set', 'set', 'reset']);
    expect(reports).toHaveLength(4);

    /* Moved while the answer was on its way: only a press changes it. */
    await box.fill('Even longer');
    await box.press('Enter');
    const apply = chat.getByRole('button', { name: 'Shield window 3 s' });
    await expect(apply).toBeInViewport({ ratio: 1 });
    await still('apply');
    await apply.click();
    await expect(chat.getByText('Shield window 2 → 3 s')).toBeVisible();

    await say('All enemies blue, the chief red, and fewer of them');
    await expect(chat.getByText('Quick spawn 3 → 2 (next floor)')).toBeVisible();
    await expect(chat.getByRole('img', { name: '#2f6bff' })).toBeInViewport({ ratio: 1 });
    await expect(undo.last()).toBeInViewport({ ratio: 1 });
    await still('colours');
  });
}
