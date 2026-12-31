// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

/* The browser tests' phone cannot say that it hovers, as some Samsung phones do (Chromium issue 41445959). Those need the
   rule too: on them the message box slides under the keyboard as on any Android phone. */
it('keeps the message box above the keyboard on every touch screen, also one that says it hovers', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/components/glass/chat-composer.css'), 'utf8');
  const [, query] = css.match(
    /@media ([^{]*) \{\s*html:has\(\.ogm-glass-composer:focus-within\) \{\s*overflow-anchor/,
  )!;
  expect(query).toBe('(pointer: coarse)');
});
