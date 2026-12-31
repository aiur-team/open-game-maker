import { render } from '@testing-library/react';
import { expect, it } from 'vitest';

import { usePinnedScroll } from './pinned-scroll';

function Page() {
  usePinnedScroll();
  return (
    <main data-testid="page">
      <header className="ogm-pinned-nav" />
      <div role="dialog" data-testid="dialog">
        <header className="ogm-pinned-nav" />
      </div>
    </main>
  );
}

function scroll(box: HTMLElement, top: number) {
  Object.defineProperties(box, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } });
  box.scrollTop = top;
  box.dispatchEvent(new Event('scroll'));
}

it('grows the blur under a heading only as far as its own content has scrolled', () => {
  const { getByTestId } = render(<Page />);
  const [page, dialog] = [...document.querySelectorAll<HTMLElement>('header')];
  const reach = (header: HTMLElement) => header.style.getPropertyValue('--ogm-pinned-scrolled');
  expect(reach(page!)).toBe('');

  scroll(getByTestId('dialog'), 12);
  expect([reach(page!), reach(dialog!)]).toEqual(['', '12px']);
  scroll(getByTestId('page'), 500);
  expect([reach(page!), reach(dialog!)]).toEqual(['48px', '12px']);
});
