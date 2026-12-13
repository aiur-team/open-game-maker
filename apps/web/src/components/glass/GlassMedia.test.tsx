import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GlassChoice, GlassCover, GlassOption, GlassPictureChoice } from './GlassMedia';

it('offers the catalogue material on a choice without changing its accessible state', () => {
  render(<GlassOption label="Adventure" icon="◆" selected accent="info" material="catalogue" />);
  expect(screen.getByRole('button', { name: 'Adventure' })).toHaveClass('ogm-option-catalogue', 'ogm-tone-info');
  expect(screen.getByRole('button', { name: 'Adventure' })).toHaveAttribute('aria-pressed', 'true');
});

it('places a caller badge inside the option, beside its icon and label', () => {
  render(
    <GlassOption
      label="Isometric"
      icon="◆"
      selected={false}
      accent="info"
      badge={<span role="img" aria-label="Suggested for RPG" />}
    />,
  );
  const option = screen.getByRole('button', { name: /Isometric/ });
  expect(option).toContainElement(screen.getByRole('img', { name: 'Suggested for RPG' }));
  expect(option.querySelector('.ogm-option-icon')).toHaveTextContent('◆');
});

it('exposes the selected state and suppresses disabled activation', () => {
  const onClick = vi.fn();
  const { rerender } = render(
    <GlassOption label="Adventure" icon="◆" selected={false} accent="warn" onClick={onClick} />,
  );
  const option = screen.getByRole('button', { name: 'Adventure' });
  expect(option).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(option);
  expect(onClick).toHaveBeenCalledOnce();
  rerender(<GlassOption label="Adventure" icon="◆" selected accent="warn" aria-disabled="true" onClick={onClick} />);
  expect(option).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(option);
  expect(onClick).toHaveBeenCalledOnce();
});

it('renders the game title, image and badges in the requested cover format', () => {
  const { container } = render(
    <GlassCover
      title="Blobs VS Blocks"
      image="/cover.png"
      imageAlt="Forest"
      aspect="phone"
      badges={<span>Private</span>}
    />,
  );
  expect(screen.getByRole('img', { name: 'Forest' })).toHaveAttribute('src', '/cover.png');
  expect(screen.getByText('Blobs VS Blocks')).toBeVisible();
  expect(screen.getByText('Private')).toBeVisible();
  expect(container.firstChild).toHaveClass('ogm-cover-phone');
});

it('shows logo artwork without the title band when the cover has a game logo', () => {
  const { container, rerender } = render(<GlassCover title="Dusk Helm" image="/cover.jpg" logo="/logo.png" />);
  expect(screen.getByRole('img', { name: 'Dusk Helm' })).toHaveAttribute('src', '/logo.png');
  expect(container.querySelector('.ogm-cover-shade, .ogm-cover-meta')).toBeNull();

  rerender(<GlassCover title="Blobs VS Blocks" image="/painted-cover.jpg" logo="/logo.png" logoInArt />);
  expect(screen.getByRole('img', { name: 'Blobs VS Blocks' })).toHaveAttribute('src', '/painted-cover.jpg');
  expect(container.querySelector('.ogm-cover-logo, .ogm-cover-shade, .ogm-cover-meta')).toBeNull();
});

it('exposes a media choice and its selected state', () => {
  const onClick = vi.fn();
  render(
    <GlassChoice aria-label="Cooler dusk" letter="B" selected onClick={onClick}>
      <img src="/dusk.png" alt="" />
    </GlassChoice>,
  );
  const choice = screen.getByRole('button', { name: 'Cooler dusk' });
  expect(choice).toHaveAttribute('aria-pressed', 'true');
  expect(choice.querySelector('img')).toHaveAttribute('src', '/dusk.png');
  fireEvent.click(choice);
  expect(onClick).toHaveBeenCalledOnce();
});

it('shows a picture choice as media over its label and detail, pressed when answered', () => {
  const onClick = vi.fn();
  render(
    <GlassPictureChoice
      label="Cooler dusk"
      media={<img src="/dusk.png" alt="" />}
      detail="Builder's pick"
      selected
      onClick={onClick}
    />,
  );
  const choice = screen.getByRole('button', { name: 'Cooler dusk' });
  expect(choice).toHaveClass('ogm-glass-choice', 'ogm-choice-picture');
  expect(choice).toHaveAttribute('aria-pressed', 'true');
  expect(choice.querySelector('.ogm-choice-media[aria-hidden="true"] img')).toHaveAttribute('src', '/dusk.png');
  expect(choice.querySelector('.ogm-choice-label')).toHaveTextContent('Cooler dusk');
  expect(choice.querySelector('.ogm-choice-detail')).toHaveTextContent("Builder's pick");
  fireEvent.click(choice);
  expect(onClick).toHaveBeenCalledOnce();
});

it('leaves a plain picture choice unpressed, without media, and shows a read-only one without a button', () => {
  const { rerender } = render(<GlassPictureChoice label="Iron" />);
  const choice = screen.getByRole('button', { name: 'Iron' });
  expect(choice).not.toHaveAttribute('aria-pressed');
  expect(choice.querySelector('.ogm-choice-media')).toBeNull();
  rerender(<GlassPictureChoice label="Iron" readOnly onClick={vi.fn()} />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('Iron').parentElement).toHaveClass('ogm-choice-picture');
});
