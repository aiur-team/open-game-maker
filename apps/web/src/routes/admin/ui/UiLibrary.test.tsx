import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import * as library from '../../../components/glass';
import { ICONS } from '../../../icons';
import * as catalogueApi from '../../catalogue/api';
import { COLLECTIONS } from './catalogue';
import { UiLibrary } from './UiLibrary';

vi.mock('../../../components/glass/catalogue/animation-stage', () => ({
  AnimationStage: class {
    load = vi.fn().mockResolvedValue(undefined);
    render = vi.fn();
    dispose = vi.fn();
  },
}));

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
      const links = [...document.querySelectorAll('a[href]')].filter((link) => link.textContent === collection.title);
      expect(links.map((link) => link.getAttribute('href'))).toEqual([`#${collection.id}`, `#${collection.id}`]);
      expect(document.getElementById(collection.id)).not.toBeNull();
    }
    const demos = COLLECTIONS.flatMap((c) => c.entries).filter((e) => e.demo);
    expect(document.querySelectorAll('.ui-specimen')).toHaveLength(demos.length);
  });

  it('demos Play as a triangle-only circle and a triangle-only pill', () => {
    render(
      <MemoryRouter>
        <UiLibrary />
      </MemoryRouter>,
    );
    const specimen = within(screen.getByTestId('specimen-glass-play-button'));
    const controls = specimen.getAllByRole('button', { name: 'Play' });
    expect(controls).toHaveLength(3);
    const [enabled, disabled] = controls.filter((control) => control.classList.contains('ogm-glass-orb'));
    expect(enabled).toBeEnabled();
    expect(disabled).toBeDisabled();
    const pill = controls.find((control) => control.classList.contains('ogm-glass-button'))!;
    expect([pill.matches(':enabled'), enabled!.textContent, pill.textContent]).toEqual([true, '', '']); /* #4101 */
  });

  it('switches every specimen to the chosen backdrop and width', () => {
    render(
      <MemoryRouter>
        <UiLibrary />
      </MemoryRouter>,
    );
    const header = within(document.querySelector<HTMLElement>('.ui-library-head')!); /* whole page: slow, #3816 */
    for (const name of ['Light', 'Phone']) fireEvent.click(header.getByRole('button', { name }));
    const specimens = [...document.querySelectorAll('.ui-specimen')];
    expect(specimens.every((s) => s.classList.contains('is-light') && s.classList.contains('is-phone'))).toBe(true);
  });

  it('shows the shared pencil in Edit and a sword in the RPG option specimen', () => {
    render(
      <MemoryRouter>
        <UiLibrary />
      </MemoryRouter>,
    );
    const [edit] = within(screen.getByTestId('specimen-edit-icon')).getAllByRole('button', { name: 'Edit' });
    const rpg = within(screen.getByTestId('specimen-glass-option')).getByRole('button', { name: 'RPG' });
    const icon = (name: string) => new DOMParser().parseFromString(ICONS[name]!, 'text/html').querySelector('svg');
    expect(edit.querySelector('svg')).toEqual(icon('edit'));
    expect(rpg.querySelector('svg')).toEqual(icon('ng-rpg'));
  });

  it('shows an editor slot in the shared browser, and loads its clips only in the asset’s window', async () => {
    const catalogueAsset = vi.spyOn(catalogueApi, 'catalogueAsset').mockImplementation(
      async (id) =>
        ({
          id,
          clips: ['idle', 'attack-melee-left'].map((name) => ({ name, duration_s: 1 })),
          previews: { source: `/api/catalog/assets/${encodeURIComponent(id)}/media/source` },
        }) as catalogueApi.Asset,
    );
    onTestFinished(() => catalogueAsset.mockRestore());
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <UiLibrary />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const slot = within(screen.getByTestId('specimen-asset-browser-slot'));
    expect(catalogueAsset).not.toHaveBeenCalled();
    fireEvent.click(slot.getByRole('button', { name: 'Review Character human, thumbs up' }));
    const review = within(screen.getByRole('dialog', { name: 'Character human' }));
    fireEvent.click(await review.findByRole('button', { name: /^Attack melee left/ }));
    fireEvent.click(review.getByRole('button', { name: 'Done' }));
    expect(slot.getByRole('checkbox', { name: /^Select Character human/u })).toHaveAttribute('aria-checked', 'true');
    expect(slot.getByRole('button', { name: 'Use for Attack' })).toBeEnabled();
  });
}, 30_000); // One cold render of the whole library can pass 5 seconds on a badly loaded machine (#3816).

describe('glass rim token', () => {
  /* Kevin 2026-12-11: the #2156 edge change "didn't show up on most elements because they don't read the shared token". */
  it('is the one edge for buttons, orbs, panes and the older circle controls', () => {
    const css = readFileSync(join(__dirname, '../../../components/glass/glass.css'), 'utf8');
    expect(css).toMatch(/\.ogm-glass-orb::after[^{]*\{[^}]*background: var\(--ogm-component-rim\)/);
    expect(css).toMatch(/\.ogm-glass-pane::before \{\s*background: var\(--ogm-component-rim\)/);
    expect(css).toMatch(
      /\.glass-controls:not\(\[data-theme='light'\]\) \{\s*--control-rim: var\(--ogm-component-rim\)/,
    );
  });

  /* The design check lets a 1px edge pass, so its colours are held here. The newest approval of each screen wins: the edge
     of 2026-12-11 everywhere, and the brighter one of 2026-12-16 (#2156) only where a later approval shows it. */
  it('has the approved colours, and the brighter ones in three places only', () => {
    const src = join(__dirname, '../../..');
    const tokens = readFileSync(join(src, 'glass-tokens.css'), 'utf8').replace(/\s+/g, '');
    const value = (name: string) => new RegExp(`--ogm-${name}:([^;]+);`).exec(tokens)?.[1];
    expect(value('component-rim')).toBe(
      'linear-gradient(180deg,rgba(255,255,255,0.55),rgba(255,255,255,0.14)22%,rgba(0,0,0,0.22)50%,rgba(255,255,255,0.14)78%,rgba(255,255,255,0.45))',
    );
    expect(value('component-rim-bright')).toBe(
      'linear-gradient(180deg,rgba(255,255,255,0.72),rgba(255,255,255,0.18)16%,rgba(0,0,0,0.32)50%,rgba(255,255,255,0.18)84%,rgba(255,255,255,0.68))',
    );
    const bright = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.css') && file !== 'glass-tokens.css')
      .flatMap((file) =>
        [
          ...readFileSync(join(src, file), 'utf8').matchAll(
            /([^{}]*)\{[^{}]*--ogm-component-rim: var\(--ogm-component-rim-bright\)/g,
          ),
        ].map(([, selector]) => selector!.replace(/\/\*[^]*?\*\//g, '').trim()),
      );
    expect(bright.sort()).toEqual([
      '.activity-screen',
      ".platform-pause-dialog[data-part='panel']",
      '.studio-menu-button:not(.studio-back-button)',
    ]);
  });

  /* Core #2478: Command picture choices use the shared glass edge token; note boxes are flat (#3913). */
  it('reaches the picture choice and keeps the note field flat', () => {
    const css = readFileSync(join(__dirname, '../../../components/glass/glass.css'), 'utf8');
    const edge = /\{[^}]*background: var\(--ogm-glass-edge\)/.source;
    expect(css).toMatch(new RegExp(`\\.ogm-choice-picture::before[^{]*${edge}`));
    expect(css).not.toMatch(/\.ogm-glass-note-field::before\b/);
  });

  it('is not overridden by screen styles for Command options or review notes', () => {
    const screens = [
      'features/build-chat/chat.css',
      'features/build-chat/command-card.css',
      'routes/review/review-screen.css',
    ].map((file) => readFileSync(join(__dirname, '../../..', file), 'utf8'));
    for (const css of screens) {
      expect(css).not.toMatch(/\.build-chat-option\b(?!s)|\.command-option-(media|label)|\.command-recommended/);
      expect(css).not.toMatch(/\.review-note-field|\.review-deck textarea/);
    }
  });
});
