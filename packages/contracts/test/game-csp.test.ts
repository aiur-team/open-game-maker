import { expect, it } from 'vitest';

import { cspProblemsInHtml } from '../src/game-csp.js';

it('checks escaped CSS URLs in style attributes when inline style checks are enabled', () => {
  const html = '<div style="background: url(&quot;https://images.example/chip.png&quot;)"></div>';
  expect(cspProblemsInHtml(html)).toEqual([]);
  expect(cspProblemsInHtml(html, { checkInlineStyles: true })).toEqual([
    'a stylesheet load of https://images.example/chip.png from another origin',
  ]);
});
