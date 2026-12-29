import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GlassButton, GlassInput, GlassOrb, GlassPlayButton, GlassProgress, GlassStatus, GlassSwitch } from './Glass';
import {
  GlassActivityBanner,
  GlassActivityRow,
  GlassMenu,
  GlassMenuItem,
  GlassResourceChip,
  GlassResourceMeter,
  GlassToast,
} from './GlassChrome';

describe('glass controls', () => {
  it('draws a pressable card from the library (core 2423)', () => {
    render(
      <>
        <GlassButton shape="card">Art</GlassButton>
        <GlassButton>Pill</GlassButton>
        <GlassOrb aria-label="Filters" tone="info" />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Art' })).toHaveClass('ogm-glass-button', 'ogm-shape-card');
    expect(screen.getByRole('button', { name: 'Pill' })).not.toHaveClass('ogm-shape-card');
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveClass('ogm-glass-orb', 'ogm-tone-info');
  });
  it('offers catalogue material without forwarding it to the native button', () => {
    render(<GlassButton material="catalogue">Skip</GlassButton>);
    const button = screen.getByRole('button', { name: 'Skip' });
    expect(button).toHaveClass('ogm-button-catalogue');
    expect(button).not.toHaveAttribute('material');
  });
  it('offers a solid orb for controls over scrolling content', () => {
    render(<GlassOrb aria-label="Scroll to latest message" material="solid" />);
    const button = screen.getByRole('button', { name: 'Scroll to latest message' });
    expect(button).toHaveClass('ogm-glass-orb', 'ogm-orb-solid');
    expect(button).not.toHaveAttribute('material');
  });
  it('keeps embedded buttons native and marks their material variant', () => {
    render(<GlassButton embedded>Attach</GlassButton>);
    expect(screen.getByRole('button', { name: 'Attach' })).toHaveClass('ogm-embedded');
    expect(screen.getByRole('button', { name: 'Attach' })).not.toHaveAttribute('embedded');
  }, 30_000);
  it('keeps native button and input semantics and labels icon-only actions', () => {
    render(
      <>
        <GlassButton disabled>Play</GlassButton>
        <GlassOrb aria-label="Menu, 2 items" badge={2}>
          icon
        </GlassOrb>
        <label htmlFor="email">Email</label>
        <GlassInput id="email" type="email" />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Menu, 2 items' })).toHaveAttribute('type', 'button');
    expect(screen.getByRole('textbox', { name: 'Email' })).toHaveAttribute('type', 'email');
  }, 30_000);
  it('marks toggles only when pressed is given', () => {
    render(
      <>
        <GlassButton pressed>Snap</GlassButton>
        <GlassOrb aria-label="Lighting" pressed={false}>
          icon
        </GlassOrb>
        <GlassButton>Plain</GlassButton>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Snap', pressed: true })).toHaveClass('ogm-toggle');
    expect(screen.getByRole('button', { name: 'Lighting', pressed: false })).toHaveClass('ogm-toggle');
    expect(screen.getByRole('button', { name: 'Plain' })).not.toHaveClass('ogm-toggle');
    expect(screen.getByRole('button', { name: 'Plain' })).not.toHaveAttribute('aria-pressed');
  });
  it('reports switch changes once and respects cancellation and disabled state', () => {
    const change = vi.fn();
    const { rerender } = render(<GlassSwitch aria-label="Voice" checked={false} onCheckedChange={change} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Voice' }));
    expect(change).toHaveBeenCalledExactlyOnceWith(true);
    rerender(
      <GlassSwitch aria-label="Voice" checked onCheckedChange={change} onClick={(event) => event.preventDefault()} />,
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Voice' }));
    expect(change).toHaveBeenCalledTimes(1);
    rerender(<GlassSwitch aria-label="Voice" checked disabled onCheckedChange={change} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Voice' }));
    expect(change).toHaveBeenCalledTimes(1);
  });
  it('exposes bounded progress and visible status text', () => {
    const { rerender } = render(
      <>
        <GlassProgress label="Build" value={125} />
        <GlassStatus tone="work">Working</GlassStatus>
      </>,
    );
    expect(screen.getByRole('progressbar', { name: 'Build' })).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText('Working')).toBeVisible();
    rerender(<GlassProgress label="Build" value={Number.NaN} />);
    expect(screen.getByRole('progressbar', { name: 'Build' })).toHaveAttribute('aria-valuenow', '0');
  });
});

it('exposes resource amounts and activity progress to assistive technology', () => {
  const open = vi.fn();
  render(
    <>
      <GlassResourceChip
        minerals={62}
        gas={40}
        mineralIcon={<span>mineral</span>}
        gasIcon={<span>gas</span>}
        onClick={open}
      />
      <GlassActivityBanner endIcon={<span>arrow</span>}>3 agents working</GlassActivityBanner>
      <GlassActivityRow title="Forest road" detail="Placing trees" progress={55} state="work" status="Working" />
    </>,
  );
  const resources = screen.getByRole('button', { name: 'Minerals 62%, Gas 40%' });
  expect(resources).toHaveTextContent('mineralgas51');
  fireEvent.click(resources);
  expect(open).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: '3 agents working' })).toBeVisible();
  expect(screen.getByRole('progressbar', { name: 'Forest road progress' })).toHaveAttribute('aria-valuenow', '55');
  expect(screen.getByText('Working')).toBeVisible();
}, 30_000);

it('does not activate or bubble aria-disabled controls', () => {
  const click = vi.fn();
  const change = vi.fn();
  const parent = vi.fn();
  render(
    <div onClick={parent}>
      <GlassButton aria-disabled="true" onClick={click}>
        Play
      </GlassButton>
      <GlassOrb aria-label="Menu" aria-disabled onClick={click}>
        icon
      </GlassOrb>
      <GlassSwitch aria-label="Voice" aria-disabled checked={false} onCheckedChange={change} />
      <GlassMenuItem aria-disabled onClick={click}>
        Settings
      </GlassMenuItem>
    </div>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Voice' }));
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(click).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(parent).not.toHaveBeenCalled();
}, 30_000);

it('groups menu actions under an accessible name', () => {
  const open = vi.fn();
  render(
    <GlassMenu label="App menu">
      <GlassMenuItem onClick={open}>Settings</GlassMenuItem>
    </GlassMenu>,
  );
  expect(screen.getByRole('group', { name: 'App menu' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(open).toHaveBeenCalledOnce();
}, 30_000);

it('exposes resource meter details and toast status', () => {
  render(
    <>
      <GlassResourceMeter resource="gas" value={6} icon={<span>rock</span>} detail="Resets Thursday" />
      <GlassToast>Forest road is ready</GlassToast>
    </>,
  );
  expect(screen.getByRole('progressbar', { name: 'Gas remaining' })).toHaveAttribute('aria-valuenow', '6');
  expect(screen.getByText('Resets Thursday')).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('Forest road is ready');
}, 30_000);

it('shows the known resource when the other is unknown, a dash when both are, and never zero', () => {
  render(<GlassResourceChip minerals={null} gas={null} mineralIcon={<span />} gasIcon={<span />} />);
  expect(screen.getByRole('button', { name: 'Minerals unknown, Gas unknown' })).toHaveTextContent('–');
  render(<GlassResourceChip minerals={null} gas={40} mineralIcon={<span />} gasIcon={<span />} />);
  const chip = screen.getByRole('button', { name: 'Minerals unknown, Gas 40%' });
  expect(chip).toHaveTextContent(/^40$/);
  expect(chip).not.toHaveClass('ogm-out');
});

// Kevin 12-24: a Play pill, like a circle, shows only the filled triangle; the word is its accessible name.
it('marks a filling Play pill and shows the triangle with no word', () => {
  render(<GlassPlayButton fill label="Play" />);
  const play = screen.getByRole('button', { name: 'Play' });
  expect(play).toHaveClass('ogm-glass-play', 'ogm-play-fill', 'ogm-tone-go');
  expect(play.querySelector('svg path')).toHaveAttribute('fill', 'currentColor');
  expect(play).toHaveTextContent('');
});
