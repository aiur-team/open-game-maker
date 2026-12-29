import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { FontsBoardRow, FontsBoardScreen } from './GlassFontsBoard';

it('renders the NgFonts board shell: glows, top bar, step dots and the Skip and Next row', () => {
  const { container } = render(
    <FontsBoardScreen
      title="Fonts"
      step={8}
      total={10}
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
  ]);
  expect(root?.querySelector('.ngf-act > .gb.acc[aria-label="Next"]')).not.toBeNull();
});

it('holds the place of a sample whose font is not there yet, instead of drawing it in another font', () => {
  const row = (loading: boolean) => (
    <FontsBoardRow name="Cinzel" sample="Quest updated" detail="Serif" loading={loading} onSelect={() => {}} />
  );
  const { container, rerender } = render(row(true));
  expect(container.querySelector('.smp')).toHaveAttribute('data-loading');
  rerender(row(false));
  expect(container.querySelector('.smp')).not.toHaveAttribute('data-loading');
});
