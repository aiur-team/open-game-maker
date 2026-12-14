import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ControlDecl } from '@ogm/contracts/browser';
import { DevPanelControls } from './DevPanelControls';

const speed: ControlDecl = {
  id: 'hero.speed',
  label: 'Speed',
  group: 'Combat',
  scope: 'global',
  path: '/globals/hero.speed',
  widget: { kind: 'slider', min: 0, max: 10 },
  default: 2,
};
afterEach(cleanup);

it('groups declared controls and resets a changed value to the shipped default', () => {
  const command = vi.fn();
  const reset = vi.fn();
  render(
    <DevPanelControls
      contexts={[{ control: speed, targets: 'global', value: 5, scopeLabel: 'Game' }]}
      changedIds={new Set(['hero.speed'])}
      onReset={reset}
      onCommand={command}
    />,
  );
  expect(screen.getByRole('region', { name: 'Combat' })).toBeVisible();
  fireEvent.change(screen.getByRole('slider', { name: 'Speed' }), { target: { value: '6' } });
  expect(command).toHaveBeenCalledWith({ op: 'set', control: 'hero.speed', targets: 'global', value: 6 });
  expect(screen.getByRole('slider', { name: 'Speed' })).toHaveClass('ogm-glass-slider');
  expect(screen.getByRole('button', { name: 'Reset Speed' })).toHaveClass('ogm-glass-orb');
  expect(screen.getByRole('button', { name: 'Reset Speed' })).toHaveTextContent('');
  fireEvent.click(screen.getByRole('button', { name: 'Reset Speed' }));
  expect(reset).toHaveBeenCalledWith('hero.speed');
});

it('offers declared colour swatches and sends the selected colour', () => {
  const command = vi.fn();
  const nonColour = 'linear-gradient(red, blue)';
  const color: ControlDecl = {
    id: 'world.tint',
    label: 'Tint',
    scope: 'global',
    path: '/globals/world.tint',
    widget: { kind: 'color', palette: ['#ffffff', '#000000', nonColour] },
    default: '#ffffff',
  };
  render(
    <DevPanelControls
      contexts={[{ control: color, targets: 'global', value: '#ffffff', scopeLabel: 'Game' }]}
      changedIds={new Set()}
      onReset={vi.fn()}
      onCommand={command}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tint: #000000' }));
  expect(command).toHaveBeenCalledWith({ op: 'set', control: 'world.tint', targets: 'global', value: '#000000' });
  expect(screen.getByRole('button', { name: `Tint: ${nonColour}` }).style.backgroundImage).toBe('');
});
