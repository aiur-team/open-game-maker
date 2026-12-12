import { fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import * as library from '../../../components/glass';
import { COLLECTIONS } from './catalogue';
import { UiLibrary } from './UiLibrary';

/*
 * The catalogue is how agents find a component before writing their own (Kevin 2026-12-11: "a storybook style page
 * that makes it quick and easy for agents to pull off the shelf elements"). A component nobody can find gets rebuilt
 * on a screen, so every export of the library must be catalogued.
 */
describe('UI library catalogue', () => {
  it('lists every component the library exports', () => {
    const catalogued = new Set(COLLECTIONS.flatMap((c) => c.entries.flatMap((e) => e.exports)));
    const exported = Object.keys(library).filter((name) => /^[A-Z]/.test(name));
    expect(exported.filter((name) => !catalogued.has(name))).toEqual([]);
  });

  it('catalogues only real exports, so an import line copied from it resolves', () => {
    for (const entry of COLLECTIONS.flatMap((c) => c.entries)) {
      for (const name of entry.exports) expect(library, `${entry.id}: ${name}`).toHaveProperty(name);
      const imported = /^import \{ (.+) \} from '..\/components\/glass';$/.exec(entry.importLine);
      for (const name of imported?.[1]?.split(', ') ?? []) expect(library, `${entry.id}: ${name}`).toHaveProperty(name);
    }
  });

  it('puts a preferred component first in every collection Kevin can link to', () => {
    for (const collection of COLLECTIONS) {
      expect(collection.id).toMatch(/^[a-z-]+$/);
      expect(collection.entries[0]?.status, collection.id).toBe(collection.id === 'assets' ? 'use' : 'preferred');
    }
    expect(new Set(COLLECTIONS.map((c) => c.id)).size).toBe(COLLECTIONS.length);
  });

  it('renders every collection with a deep link and every demo', () => {
    render(
      <MemoryRouter>
        <UiLibrary />
      </MemoryRouter>,
    );
    for (const collection of COLLECTIONS) {
      const links = screen.getAllByRole('link', { name: collection.title });
      expect(links.map((link) => link.getAttribute('href'))).toEqual([`#${collection.id}`, `#${collection.id}`]);
      expect(document.getElementById(collection.id)).not.toBeNull();
    }
    const demos = COLLECTIONS.flatMap((c) => c.entries).filter((e) => e.demo);
    expect(document.querySelectorAll('.ui-specimen')).toHaveLength(demos.length * 2);
  });

  /* Kevin 2026-12-11 (core #2489): light mode is judged beside dark, so every demo shows both at once. */
  it('shows every demo in dark and light side by side, at the chosen width', () => {
    render(
      <MemoryRouter>
        <UiLibrary />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Phone' }));
    for (const pair of document.querySelectorAll('.ui-specimens')) {
      expect(pair.classList.contains('is-phone')).toBe(true);
      expect([...pair.children].map((s) => s.getAttribute('data-ogm-theme'))).toEqual(['dark', 'light']);
    }
    const inputs = screen.getAllByLabelText('Name');
    expect(inputs).toHaveLength(2);
    expect(inputs[0]?.id).not.toBe(inputs[1]?.id);
  });

  it('keeps each specimen theme when its demo dialog opens in a portal', () => {
    render(
      <MemoryRouter>
        <UiLibrary />
      </MemoryRouter>,
    );
    for (const theme of ['dark', 'light']) {
      const specimen = screen.getByTestId(`specimen-glass-dialog-${theme}`);
      fireEvent.click(within(specimen).getByRole('button', { name: 'Open dialog' }));
      const dialog = screen.getByRole('dialog', { name: 'Leave game?' });
      expect(dialog.parentElement).toHaveAttribute('data-ogm-theme', theme);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
    }
  });

  /* Kevin 2026-12-11: "a toggle in the storybook page" switches the whole app, the same one as in Settings. */
  it('has the app-wide light mode switch', () => {
    localStorage.clear();
    render(
      <MemoryRouter>
        <UiLibrary />
      </MemoryRouter>,
    );
    const toggle = screen.getByRole('switch', { name: 'Light mode' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    expect(document.documentElement.dataset.ogmTheme).toBe('light');
    expect(localStorage.getItem('ogm.theme')).toBe('light');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    const lightButton = screen.getByTestId('specimen-glass-button-light');
    fireEvent.click(screen.getByRole('button', { name: 'Prism' }));
    expect(localStorage.getItem('ogm.theme')).toBe('prism');
    expect(screen.getByTestId('specimen-glass-button-prism')).toBe(lightButton);
    for (const pair of document.querySelectorAll('.ui-specimens')) {
      expect([...pair.children].map((s) => s.getAttribute('data-ogm-theme'))).toEqual(['dark', 'prism']);
    }
    fireEvent.click(toggle);
    expect(document.documentElement.dataset.ogmTheme).toBe('dark');
    expect(screen.getByTestId('specimen-glass-button-prism')).toBe(lightButton);
    localStorage.clear();
  });
});

describe('glass rim token', () => {
  it('uses the generated theme-aware token for option icons', () => {
    const css = readFileSync(join(__dirname, '../../../components/glass/glass.css'), 'utf8');
    expect(css).toMatch(/\.ogm-option-icon\s*\{\s*color:\s*var\(--ogm-component-action-ink\)/);
  });

  it('uses theme-aware ink for selected catalogue labels', () => {
    const css = readFileSync(join(__dirname, '../../../components/glass/glass.css'), 'utf8');
    expect(css).toMatch(
      /\.ogm-glass-option\.ogm-option-catalogue\[aria-pressed='true'\]\s*\{\s*color:\s*var\(--ogm-component-option-catalogue-selected-ink\)/,
    );
  });

  /* Kevin 2026-12-11: the #2156 edge change "didn't show up on most elements because they don't read the shared token". */
  it('is the one edge for buttons, orbs, panes and the older circle controls', () => {
    const css = readFileSync(join(__dirname, '../../../components/glass/glass.css'), 'utf8');
    expect(css).toMatch(/\.ogm-glass-orb::after[^{]*\{[^}]*background: var\(--ogm-component-rim\)/);
    expect(css).toMatch(/\.ogm-glass-pane::before \{\s*background: var\(--ogm-component-rim\)/);
    expect(css).toMatch(
      /\.glass-controls:not\(\[data-theme='light'\]\) \{\s*--control-rim: var\(--ogm-component-rim\)/,
    );
  });

  /* Core #2478: Command picture choices and review note boxes draw their edge from the shared glass edge token. */
  it('reaches the picture choice and the note field', () => {
    const css = readFileSync(join(__dirname, '../../../components/glass/glass.css'), 'utf8');
    const edge = /\{[^}]*background: var\(--ogm-glass-edge\)/.source;
    expect(css).toMatch(new RegExp(`\\.ogm-choice-picture::before[^{]*${edge}`));
    expect(css).toMatch(new RegExp(`\\.ogm-glass-note-field::before[^{]*${edge}`));
  });

  it('is not overridden by screen styles for Command options or review notes', () => {
    const screens = [
      'features/build-chat/chat.css',
      'features/build-chat/command-card.css',
      'features/worker-builds/re-review-checkbox.css',
      'routes/review/review-screen.css',
    ].map((file) => readFileSync(join(__dirname, '../../..', file), 'utf8'));
    for (const css of screens) {
      expect(css).not.toMatch(/\.build-chat-option\b(?!s)|\.command-option-(media|label)|\.command-recommended/);
      expect(css).not.toMatch(/\.review-note-field|\.review-deck textarea/);
    }
  });
});
