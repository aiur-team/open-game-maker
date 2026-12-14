import { expect, it, vi } from 'vitest';

import { SdkHostApi } from './host-api.js';

it('reports editor panel visibility and current values to the host', () => {
  const send = vi.fn();
  const host = new SdkHostApi(send, () => undefined);

  host.editor?.setPanels([{ id: 'tuning', visible: false, values: { 'hero.speed': 4 } }]);

  expect(send).toHaveBeenCalledWith('editor.panels.set', {
    panels: [{ id: 'tuning', visible: false, values: { 'hero.speed': 4 } }],
  });
});
