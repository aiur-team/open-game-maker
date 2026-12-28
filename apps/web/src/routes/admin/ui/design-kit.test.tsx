import { render } from '@testing-library/react';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';

import { COLLECTIONS } from './catalogue';
import { UiLibrary } from './UiLibrary';

vi.mock('../../../components/glass/catalogue/animation-stage', () => ({
  AnimationStage: class {
    load = vi.fn().mockResolvedValue(undefined);
    render = vi.fn();
    dispose = vi.fn();
  },
}));

const root = resolve(import.meta.dirname, '../../../../../..');
const web = join(root, 'apps/web/src');
const kit = join(root, 'prototypes/ui/_kit');

/** The styles the real components load: the tokens, then every stylesheet of the library. */
function styles(): string {
  const library = readdirSync(join(web, 'components/glass'), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.css'))
    .sort()
    .map((name) => join('components/glass', name));
  return ['tokens.css', 'glass-tokens.css', 'glass-board-tokens.css', ...library]
    .map((name) => `/* apps/web/src/${name} */\n${readFileSync(join(web, name), 'utf8')}`)
    .join('\n');
}

/*
 * Designs are made of the app's own parts (Kevin 2026-12-22, #3945: "do our best to make the claude artifact designs
 * very product ready, single components etc"). This writes prototypes/ui/_kit: each component's real markup, as the
 * catalogue at /admin/ui shows it, and its styles. OGM_DESIGN_KIT=write refreshes it.
 */
it('exports every component of the library with its markup and classes', () => {
  const { container } = render(
    <MemoryRouter>
      <UiLibrary />
    </MemoryRouter>,
  );
  const parts = COLLECTIONS.flatMap((collection) =>
    collection.entries
      .filter((entry) => entry.demo && entry.status !== 'deprecated')
      .map((entry) => {
        const specimen = container.querySelector(`[data-testid="specimen-${entry.id}"]`);
        const html = (specimen?.innerHTML ?? '').replace(/(?:data:[a-z/+-]+;base64,)[A-Za-z0-9+/=]{200,}/g, '');
        const { id, name, exports, importLine, rule } = entry;
        return { id, name, collection: collection.id, components: exports, import: importLine, rule, html };
      }),
  );
  expect(parts.length).toBeGreaterThan(50);
  expect(parts.filter((part) => !part.html).map((part) => part.id)).toEqual([]);
  // eslint-disable-next-line no-restricted-properties -- the refresh job sets it, outside any runtime configuration
  if (process.env.OGM_DESIGN_KIT !== 'write') return;
  rmSync(kit, { recursive: true, force: true });
  mkdirSync(join(kit, 'parts'), { recursive: true });
  for (const { html, ...part } of parts)
    writeFileSync(
      join(kit, 'parts', `${part.id}.html`),
      `<!-- ${part.name}: ${part.rule}\n     ${part.import} -->\n${html}\n`,
    );
  writeFileSync(join(kit, 'kit.css'), styles());
  const index = parts.map((part) => ({ ...part, html: undefined })); // the markup is in parts/
  writeFileSync(join(kit, 'parts.json'), `${JSON.stringify(index, null, 2)}\n`);
});
