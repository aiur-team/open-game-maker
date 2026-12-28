import { describe, expect, it } from 'vitest';

import { c01Manifest } from '../../src/checks/c01-manifest.js';
import { fakeContext, SPEED } from '../fake-session.js';

describe('C1 manifest-valid', () => {
  it('passes a valid manifest with unique ids', async () => {
    expect((await c01Manifest.run(fakeContext())).status).toBe('pass');
  });

  it('fails a duplicate control id and names it', async () => {
    const result = await c01Manifest.run(fakeContext({ controls: [SPEED, { ...SPEED, label: 'Again' }] }));
    expect(result).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('duplicate control id player.speed'),
    });
  });

  it('fails an editor that names a control the game does not have, and says where', async () => {
    const chip = { id: 'rules', label: 'Rules', kind: 'controls', controls: ['player.sped'] };
    const editorCategories = [{ id: 'rules', label: 'Rules', icon: 'dice', subcategories: [chip] }];
    const result = await c01Manifest.run(fakeContext({ manifest: { editorCategories } as never }));
    expect(result.detail).toContain('editorCategories.0.subcategories.0.controls.0: player.sped is not declared');
    expect(result.status).toBe('fail');
  });

  it('fails a test switch that is a saved control too', async () => {
    const id = 'test.safe';
    const editor = { test: [{ id, label: 'Safe', widget: { kind: 'toggle' }, default: false }] };
    const control = { ...SPEED, id, widget: { kind: 'toggle' as const }, default: false };
    const result = await c01Manifest.run(fakeContext({ controls: [control], manifest: { editor } as never }));
    expect(result.detail).toContain('so it would be saved');
  });

  it('fails a manifest the contract rejects', async () => {
    const result = await c01Manifest.run(fakeContext({ manifest: { view: 'nowhere' as never } }));
    expect(result.status).toBe('fail');
  });
});
