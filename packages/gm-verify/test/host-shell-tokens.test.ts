import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

it('bundles the signed PC pointer legend token into the standalone host shell', () => {
  const tokens = JSON.parse(
    readFileSync(new URL('../../../docs/design/ogm-glass/tokens.json', import.meta.url), 'utf8'),
  ) as { component: Record<string, string> };
  const css = readFileSync(new URL('../dist/shell/host-shell.css', import.meta.url), 'utf8');
  const actual = css.match(/--ogm-component-pc-legend-fill:\s*([^;]+)/)?.[1];
  const normalize = (value: string) => value.replace(/\s+/g, '').replace(/0\.(\d+)/g, '.$1');
  expect(actual && normalize(actual)).toBe(normalize(tokens.component['pc-legend-fill']!));
});
