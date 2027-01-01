import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { acquire, branchUrl, ids, jsonHeaders, setup, transaction } from './design-route-fixtures.js';

const control = (id: string, widget: object, value: unknown, more: object = {}) => ({
  ...{ id, label: id, scope: 'global', path: `/globals/${id}`, widget, default: value },
  ...more,
});
const count = { kind: 'count', min: 1, max: 15, semantics: 'param' };
const controls = [
  control('rules.levels', count, 3),
  control('rules.start', count, 1, { below: { control: 'rules.levels' } }),
  control('rules.fall', { kind: 'curve', min: 2, max: 60, length: { control: 'rules.levels' } }, [48, 38, 28]),
];

/* Each value fits its own widget. Together the game would refuse them, and the person could not tell why. */
it('refuses a step that leaves values apart that belong together', async () => {
  const { app, deps } = await setup();
  const file = join(deps.config.gamesRoot, ids.game, ids.build, 'manifest.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), controls }));
  const { body: lease } = await acquire(app, 'one');
  let rev = 0;
  const send = async (values: Record<string, unknown>, op: 'set' | 'reset' = 'set') => {
    const changes = Object.entries(values);
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(rev, lease.token, 'one', 1),
        commands: changes.map(([id, value]) => ({
          ...{ op, control: id, targets: 'global' },
          ...(op === 'set' && { value }),
        })),
        patches: changes.map(([id, value]) => ({
          ...{ op: op === 'set' ? 'add' : 'remove', path: ['globals', id] },
          ...(op === 'set' && { value }),
        })),
        inverse: [],
      }),
    });
    if (response.ok) rev += 1;
    return { status: response.status, text: await response.text() };
  };
  expect(await send({ 'rules.levels': 5 })).toMatchObject({
    status: 422,
    text: expect.stringContaining('value_length'),
  });
  expect(await send({ 'rules.start': 4 })).toMatchObject({ status: 422, text: expect.stringContaining('value_below') });
  expect(await send({ 'rules.levels': 5, 'rules.fall': [48, 38, 28, 28, 28] })).toMatchObject({ status: 200 });
  expect(await send({ 'rules.levels': undefined }, 'reset')).toMatchObject({
    ...{ status: 422, text: expect.stringContaining('value_length') },
  });
  expect(await send({ 'rules.levels': undefined, 'rules.fall': undefined }, 'reset')).toMatchObject({ status: 200 });
});
