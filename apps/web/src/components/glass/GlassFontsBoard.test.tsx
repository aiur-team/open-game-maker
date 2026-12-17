import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { FontsBoardScreen, fitSampleSize } from './GlassFontsBoard';

it('sizes each font sample so its widest word fits, between the board limits', () => {
  expect(fitSampleSize(80, 98)).toBe(22);
  expect(fitSampleSize(120, 98)).toBe(17);
  expect(fitSampleSize(400, 98)).toBe(9);
  expect(fitSampleSize(0, 98)).toBe(22);
});

it('renders the NgFonts board shell: glows, top bar, step dots and the Skip and Next row', () => {
  const { container } = render(
    <FontsBoardScreen
      title="Fonts"
      step={8}
      total={11}
      onBack={() => {}}
      onSkip={() => {}}
      onNext={() => {}}
      preview={null}
    >
      {null}
    </FontsBoardScreen>,
  );
  const root = container.querySelector('.ngf.g.cat');
  expect(root?.querySelectorAll('.glows > i')).toHaveLength(4);
  expect(root?.querySelector('.top > .gb.round[aria-label="Back"]')).not.toBeNull();
  expect([...root!.querySelectorAll('.dots > i')].map((dot) => dot.className)).toEqual([
    ...Array<string>(7).fill('done'),
    'on',
    '',
    '',
    '',
  ]);
  expect(root?.querySelector('.ngf-act > .gb.acc[aria-label="Next"]')).not.toBeNull();
});
