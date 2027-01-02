import { expect, it } from 'vitest';

import { actionsOn, code, firstFiles } from './two-makers-actions.js';
import { MAKERS, studioOnThisMachine } from './two-makers-world.js';

/* A value that was changed since the last build is in the release's snapshot, not in the build that the copy opens. */
it('a copy starts with the values that were released, and its offer leaves them alone', async () => {
  const machine = await studioOnThisMachine();
  const studio = actionsOn(machine);
  const [one, two] = MAKERS;
  machine.github.start('harbour', firstFiles(5, 1, code(1, 'red')));
  const original = studio.register(one, 'harbour');
  await studio.build(original);
  await studio.setValue(original, 'world.gravity', 7);
  await studio.publish(original);

  const copy = await studio.copy(original, two, 'harbour again');
  const app = (await studio.design(copy)).doc.globals['world.gravity'];
  const repository = studio.valuesIn(copy, 'main')['world.gravity'];
  await studio.setValue(copy, 'world.wind', 2);
  const { id } = await studio.offer(copy, 'Only the wind');
  const offered = studio.valuesIn(original, `refs/ogm/offer/${id}`)['world.gravity'];
  expect({ app, repository, offered }, 'gravity was released as 7').toEqual({ app: 7, repository: 7, offered: 7 });
}, 60_000);
