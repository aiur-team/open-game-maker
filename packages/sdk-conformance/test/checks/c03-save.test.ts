import { existsSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { c03Save } from '../../src/checks/c03-save.js';
import { fakeContext } from '../fake-session.js';

const imported = { capabilities: ['external-game'] };

describe('C3 save-round-trip', () => {
  it('passes when the paused save restores byte-equal and keeps it for the next --previous', async () => {
    const result = await c03Save.run(fakeContext());
    expect(result.status).toBe('pass');
    expect(existsSync(result.artifacts![0]!)).toBe(true);
  });

  it('fails when restore loses a field, naming its path', async () => {
    const result = await c03Save.run(fakeContext({ restoreDropsScore: true }));
    expect(result).toMatchObject({ status: 'fail', detail: expect.stringContaining('/score') });
  });

  it('starts an imported game again from its save instead of restoring it while it runs', async () => {
    const ctx = fakeContext({ manifest: imported });
    const result = await c03Save.run(ctx);
    expect(result).toMatchObject({
      status: 'pass',
      detail: expect.stringContaining('a fresh start accepted save v1 without an error'),
    });
    expect(ctx.sessions).toHaveLength(2);
    expect(ctx.sessions[1]!.options.save).toMatchObject({ saveSchemaVersion: 1, data: { score: 60 } });
    expect(existsSync(result.artifacts![0]!)).toBe(true);
  });

  it('fails an imported game that does not start from its own save', async () => {
    const result = await c03Save.run(fakeContext({ manifest: imported, refusesStartSave: true }));
    expect(result).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('did not accept its own save'),
    });
  });
});
