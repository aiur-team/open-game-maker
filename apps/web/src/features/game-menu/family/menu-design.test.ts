// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

const project = resolve('../../docs/design/ux-canvas/project');

function readMenuBoard(name: string) {
  const html = readFileSync(resolve(project, `${name}.dc.html`), 'utf8');
  return new DOMParser().parseFromString(html, 'text/html');
}

it.each([
  ['PauseMenu', 'resume', 'Games.dc.html'],
  ['PauseMenuPlayer', 'resume', 'Games.dc.html'],
  ['EditMenu', 'play', 'Games.dc.html'],
  ['PauseLandscape', 'resume', 'GamesLandscape.dc.html'],
])('%s keeps the paired actions and canvas navigation', (name, playPart, gamesTarget) => {
  const board = readMenuBoard(name);
  const play = board.querySelector(`[data-part="${playPart}"]`);
  const leave = board.querySelector('[data-part="leave"]');
  if (!play || !leave) throw new Error('the canvas must contain both actions');
  expect(play?.classList.contains('ogm-tone-go')).toBe(true);
  expect(leave?.classList.contains('ogm-tone-danger')).toBe(true);
  expect([...play.parentElement!.children]).toEqual([play, leave]);
  expect(leave.getAttribute('aria-label')).toBe('Leave game');
  expect(leave.querySelector('path[d^="M5 21V5l8-2"]')).not.toBeNull();
  expect(leave.getAttribute('onclick')).toContain(gamesTarget);
  expect([...board.querySelectorAll('helmet style')].some((style) => style.textContent?.includes('.mf-panel'))).toBe(
    true,
  );
  expect(board.querySelector('script[data-menu-preview]')?.textContent?.trim()).toBeTruthy();
  expect(board.querySelector('[aria-label="Sound"]')).not.toBeNull();
  expect(board.querySelector('[aria-label="More"]')).not.toBeNull();
  if (name !== 'EditMenu') expect(board.querySelector('[data-part="restart"]')).not.toBeNull();
  if (name === 'EditMenu') {
    expect(board.querySelector('[aria-label="Ask for a change"]')).not.toBeNull();
    expect(board.body.textContent).toContain('Activity');
    expect(board.body.textContent).toContain('Versions');
  }
  if (name === 'PauseLandscape') {
    expect(board.querySelector('[aria-label="Edit"]')?.getAttribute('onclick')).toContain('EditorLandscape.dc.html');
  }
});

it('keeps canvas sound and creator destinations usable', () => {
  document.documentElement.dataset.menuRole = 'editor';
  document.body.innerHTML =
    '<div class="mf-panel"><div class="mf-head"></div><div class="mf-body"><button aria-label="Sound" aria-expanded="false"></button><button aria-label="More"></button><div class="mf-sound" inert></div></div></div>';
  const script = readMenuBoard('EditMenu').querySelector('script[data-menu-preview]')?.textContent;
  if (!script) throw new Error('the canvas must contain the menu preview script');
  new Function('document', script)(document);
  const sound = screen.getByRole('button', { name: 'Sound' });
  fireEvent.click(sound);
  expect(sound).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('slider', { name: 'Volume' })).toBeInTheDocument();
  fireEvent.click(sound);
  expect(sound).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  expect(screen.getByRole('link', { name: 'Review' })).toHaveAttribute('href', 'Review.dc.html');
  expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', 'Admin.dc.html');
  expect(screen.getByRole('button', { name: 'Credits' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('button', { name: 'More' })).toBeVisible();
  document.body.replaceChildren();
  delete document.documentElement.dataset.menuRole;
});
