import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { rawControls } from '../raw-controls.testing';
import { AccessibilityPage, ControlsPage, GameOptionsPage, RunOptionsPage } from './SettingsPages';

const OPTIONS: NonNullable<GameManifest['gameOptions']> = [
  { id: 'gore', kind: 'toggle', label: 'Gore', default: true },
  { id: 'pace', kind: 'choice', label: 'Pace', default: 'slow', choices: [{ value: 'slow', label: 'Slow' }] },
  { id: 'foes', kind: 'number', label: 'Foes', default: 2, min: 0, max: 10, step: 2 },
];

// Core #2423: switches, sliders, selects, segmented choices, steppers and buttons come from the UI library. The key
// cells of the controls page stay their own (the remap surface, left in place for its own review).
it('builds every settings page from the UI library', () => {
  const { container, rerender } = render(<AccessibilityPage settings={{} as never} onChange={vi.fn()} />);
  expect(screen.getByRole('switch', { name: 'Reduce motion' })).toHaveClass('ogm-glass-switch');
  expect(screen.getByRole('slider', { name: 'Screen shake' })).toHaveClass('ogm-glass-slider');
  // The row's visible name still belongs to its control.
  expect(screen.getByLabelText('Effect intensity', { selector: 'input' })).toHaveClass('ogm-glass-slider');
  expect(rawControls(container)).toEqual([]);
  rerender(<GameOptionsPage options={OPTIONS} values={{}} onChange={vi.fn()} />);
  expect(screen.getByRole('combobox', { name: 'Pace' }).parentElement).toHaveClass('ogm-glass-select');
  expect(rawControls(container)).toEqual([]);
  rerender(<RunOptionsPage options={OPTIONS} values={{}} onChange={vi.fn()} onPlay={vi.fn()} />);
  expect(screen.getByRole('group', { name: 'Pace' })).toHaveClass('ogm-glass-segmented');
  expect(screen.getByRole('button', { name: 'Lower foes' })).toHaveClass('ogm-glass-orb');
  expect(screen.getByRole('button', { name: 'Play' })).toHaveClass('ogm-glass-button', 'ogm-glass-play', 'ogm-tone-go');
  expect(rawControls(container)).toEqual([]);
  rerender(<ControlsPage actions={{}} bindings={{ Space: 'jump' }} onChange={vi.fn()} onReset={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Reset controls' })).toHaveClass('ogm-glass-button');
  expect(rawControls(container, ['.mf-key'])).toEqual([]);
});

afterEach(cleanup);

it('keeps conversation voice choices out of in-game Controls', () => {
  render(<ControlsPage actions={{}} bindings={{ Space: 'jump' }} onChange={vi.fn()} onReset={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Reset controls' })).toBeVisible();
  expect(screen.queryByText(/talk live|read repli(?:es|cas)/i)).toBeNull();
});

// A binding the browser or the game keeps for itself would leave the player unable to act or to get out.
it('takes only a free, unmodified key as a new binding', () => {
  const onChange = vi.fn();
  render(
    <ControlsPage
      actions={{}}
      bindings={{ Space: 'jump', KeyK: 'hit' }}
      reservedKeys={['KeyR']}
      onChange={onChange}
      onReset={vi.fn()}
    />,
  );
  const jump = screen.getByRole('button', { name: 'jump: Space' });
  const press = (code: string, extra = {}) => fireEvent.keyDown(jump, { key: code, code, ...extra });
  fireEvent.click(jump);
  press('F5');
  press('KeyR');
  press('KeyK');
  press('KeyJ', { ctrlKey: true });
  expect(onChange).not.toHaveBeenCalled();
  expect(jump).toHaveAccessibleName('jump: press a key');
  press('KeyJ');
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ KeyJ: 'jump', KeyK: 'hit' });
  for (const code of ['Escape', 'Tab']) {
    fireEvent.click(jump);
    press(code);
    expect(jump).toHaveAccessibleName('jump: Space');
  }
  expect(onChange).toHaveBeenCalledOnce();
});

it('changes accessibility settings one at a time', () => {
  const onChange = vi.fn();
  render(<AccessibilityPage settings={{} as never} onChange={onChange} />);
  fireEvent.click(screen.getByRole('switch', { name: 'Reduce motion' }));
  expect(onChange).toHaveBeenLastCalledWith({ reduceMotion: true });
  fireEvent.change(screen.getByRole('slider', { name: 'Text size' }), { target: { value: '1.5' } });
  expect(onChange).toHaveBeenLastCalledWith({ textScale: 1.5 });
});

it('keeps the other game options when one changes', () => {
  const onChange = vi.fn();
  render(
    <GameOptionsPage
      options={[
        { id: 'gore', kind: 'toggle', label: 'Gore', default: true },
        { id: 'pace', kind: 'choice', label: 'Pace', default: 'slow', choices: [{ value: 'fast', label: 'Fast' }] },
        { id: 'foes', kind: 'number', label: 'Foes', default: 2, min: 0, max: 10, step: 2 },
      ]}
      values={{ gore: false }}
      onChange={onChange}
    />,
  );
  expect(screen.getByRole('switch', { name: 'Gore' })).not.toBeChecked();
  fireEvent.change(screen.getByRole('combobox', { name: 'Pace' }), { target: { value: 'fast' } });
  expect(onChange).toHaveBeenLastCalledWith({ gore: false, pace: 'fast' });
  fireEvent.change(screen.getByRole('slider', { name: 'Foes' }), { target: { value: '6' } });
  expect(onChange).toHaveBeenLastCalledWith({ gore: false, foes: 6 });
});
