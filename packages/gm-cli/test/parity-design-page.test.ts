import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { designSource } from '../src/look/parity-design-page.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const design = 'prototypes/ui/review-everywhere/design.json';

it('opens a named page of a design at its own address and state', () => {
  const { file, state } = designSource(root, design, 'chat');
  expect(file).toMatch(/review-everywhere\/prototype\.html$/);
  expect(state?.at).toMatch(/^#chat/);
  expect(designSource(root, design, 'collapsed').state?.steps.length).toBeGreaterThan(0);
});

it('refuses a page the design does not have', () => {
  expect(() => designSource(root, design, 'no-such-page')).toThrow('the design has no page no-such-page');
  expect(() => designSource(root, design)).toThrow('give its name');
});

it('opens a board as it is', () => {
  const board = designSource(root, 'docs/design/ux-canvas/project/Review.dc.html');
  expect(board.file).toMatch(/Review\.dc\.html$/);
  expect(board.state).toBeUndefined();
});
