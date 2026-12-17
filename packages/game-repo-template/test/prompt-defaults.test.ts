import { expect, it } from 'vitest';

import { renderDaemonFiles } from '../src/daemon-files.js';

it('directs both daemon types to branch from main unless the ticket requests a stack', () => {
  for (const context of [undefined, { gameSlug: 'castle-run' }]) {
    const { prompt } = renderDaemonFiles(context);
    expect(prompt).toContain(
      'start your ticket branch from `main` and declare any prerequisite as a ticket dependency',
    );
    expect(prompt).toContain('only when the ticket explicitly asks for a stack');
  }
});
