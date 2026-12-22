import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { NewGameActions, NewGameFrame } from './NewGameFrame';

describe('NewGameFrame', () => {
  it('copies the Ng* board shell: .top header, .gb.round Back, .dots and the .gb Skip / .gb.acc Next footer', () => {
    const back = vi.fn();
    const skip = vi.fn();
    const next = vi.fn();
    const { container } = render(
      <NewGameFrame
        step="family"
        index={2}
        title="Look"
        back={back}
        finishing={false}
        footer={
          <footer className="new-game-foot">
            <NewGameActions onSkip={skip} onNext={next} />
          </footer>
        }
      >
        <div />
      </NewGameFrame>,
    );

    expect(container.querySelector('section.new-game-screen.cat > header.new-game-head.top > h1')).toHaveTextContent(
      'Look',
    );
    const dots = screen.getByRole('img', { name: 'Step 3 of 10' });
    expect(dots).toHaveClass('dots');
    expect([...dots.children].map((dot) => dot.className)).toEqual(['done', 'done', 'on', ...Array(7).fill('')]);
    for (const [name, classes, handler] of [
      ['Back', ['gb', 'round'], back],
      ['Skip', ['gb'], skip],
      ['Next', ['gb', 'acc'], next],
    ] as const) {
      const control = screen.getByRole('button', { name });
      expect(control).toHaveClass(...classes);
      fireEvent.click(control);
      expect(handler).toHaveBeenCalledOnce();
    }
  });
});
