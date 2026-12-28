import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { setup } from './work-setup.js';

// A report's title was its whole text; the worker sums it up on the ticket first (#4106).
it('takes the short title a bug report got on its ticket, and leaves other requests alone', async () => {
  const { deps, set, poll, job } = setup('filed');
  const title = () => (JSON.parse(job().plan) as { title: string }).title;
  set(142, { state: 'open', title: 'Endless walk after the shift' });
  await poll();
  expect(title()).toBe('Jump');
  deps.db.update(schema.jobs).set({ idempotencyKey: 'edit:bug-1' }).where(eq(schema.jobs.id, 'j_1')).run();
  await poll();
  expect(title()).toBe('Endless walk after the shift');
  expect(JSON.parse(job().plan)).toMatchObject({ summary: 'Higher' });
});

it('keeps the title the helper gave when the ticket was filed before that, until the worker gives it another', async () => {
  const { deps, set, poll, job } = setup('filed');
  const plan = {
    ...(JSON.parse(job().plan) as object),
    title: 'Endless walk after the café shift',
    summary: 'After the café shift I keep  walking, and walking.',
  };
  deps.db
    .update(schema.jobs)
    .set({ idempotencyKey: 'edit:bug-1', plan: JSON.stringify(plan) })
    .where(eq(schema.jobs.id, 'j_1'))
    .run();
  const title = () => (JSON.parse(job().plan) as { title: string }).title;
  // The app's first words, and what an app from before this change sends.
  for (const filed of ['After the café shift I keep', 'Bug: After the café shift I keep walking…', 'Bug report']) {
    set(142, { state: 'open', title: filed });
    await poll();
    expect(title(), filed).toBe('Endless walk after the café shift');
  }
  set(142, { state: 'open', title: 'Player never stops walking' });
  await poll();
  expect(title()).toBe('Player never stops walking');
});
