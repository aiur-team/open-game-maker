// @vitest-environment node
import { expect, it, vi } from 'vitest';

vi.mock('../../components/glass', () => {
  throw new Error('the comparison needs no interface');
});

/* The API's tests run the comparison without a page, where the interface's modules cannot load. */
it('compares a panel with its defaults without loading the interface', async () => {
  const { panelChanges } = await import('./panel-changes');
  expect(panelChanges).toBeTypeOf('function');
});
