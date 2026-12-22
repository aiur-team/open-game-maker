import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const page = new JSDOM(readFileSync(`${dist}/index.html`, 'utf8')).window.document;
const sections = [...page.querySelectorAll('.hv-sec')];
const items = (id: string) => [...page.querySelectorAll(`#${id} li`)].map((item) => item.textContent?.trim());

describe('home page', () => {
  it('tells the story in the order the creator asked for (#3747)', () => {
    expect([...page.querySelectorAll('h1')].map((title) => title.textContent)).toEqual([
      'Game Factory that Supports Humans',
    ]);
    expect(page.querySelector('#top .hv-sub')?.textContent).toBe('Humans bring art, agents bring code');
    expect(page.querySelector('#top .hv-wrap > img')?.getAttribute('alt')).toBe('Open Game Maker');
    expect(sections.map((section) => [section.id, section.querySelector('h1, h2')?.textContent])).toEqual([
      ['top', 'Game Factory that Supports Humans'],
      ['create', 'Create a game'],
      ['assets', 'Bring your own assets'],
      ['games', 'Pick a game'],
      ['edit', 'Edit while you play'],
      ['editor', 'Get your hands dirty'],
      ['factory', 'Oversee the Software Factory'],
      ['review', 'Continuous review'],
      ['live', 'Play\u00a0together, live'],
      ['devices', 'Every screen'],
    ]);
  });

  it('keeps the bullets the creator named, and at most three per section', () => {
    expect(items('assets')).toContain('Generate assets that match the rest of your game.');
    expect(items('games')).toContain('Import an open source game into the engine and play it from the launcher.');
    expect(items('games')).toContain('Play your games on Steam Deck.');
    for (const list of page.querySelectorAll('.hv-copy ul:not(.hv-styles), .hv-more ul'))
      expect(list.children.length).toBeLessThanOrEqual(3);
  });

  it('shows one device per section, four for the four player match, and several in Every screen', () => {
    expect(sections.map((section) => section.querySelectorAll('.hv-dev').length)).toEqual([
      0, 1, 1, 1, 1, 1, 0, 0, 4, 4,
    ]);
  });

  it('gives every picture words, sizes and lazy loading, and ships each size', () => {
    const pictures = [...page.querySelectorAll('.hv-shot img, .hv-options img')];
    expect(pictures).toHaveLength(16);
    for (const picture of pictures) {
      expect(picture.getAttribute('alt')).toMatch(/\S/);
      expect(picture.getAttribute('loading')).toBe('lazy');
      /* The match's stills are its film's first picture, at the film's own size. */
      const film = picture.closest('#live');
      const files = (film ? picture.getAttribute('src')! : picture.getAttribute('srcset')!).split(',');
      if (!film) expect(files.length).toBeGreaterThan(1);
      for (const file of files) expect(existsSync(`${dist}${file.trim().split(' ')[0]}`), file).toBe(true);
    }
  });

  it('versions the immutable logo URL with the shipped file bytes', () => {
    const version = createHash('sha256')
      .update(readFileSync(`${dist}/hero/logo.webp`))
      .digest('hex')
      .slice(0, 10);
    for (const logo of page.querySelectorAll('img[alt="Open Game Maker"]'))
      expect(logo.getAttribute('src')).toBe(`/hero/logo.webp?v=${version}`);
  });

  it('ends in Every screen, with the two ways in', () => {
    expect(page.querySelector('main')!.lastElementChild!.id).toBe('devices');
    expect(
      [...page.querySelectorAll('#devices .hv-acts a')].map((link) => [
        link.textContent?.trim(),
        link.getAttribute('href'),
      ]),
    ).toEqual([
      ['Try it', '/signin'],
      ['Host it', '/setup'],
    ]);
  });

  it('gives each section a colour of its own in both modes, the whole rainbow down the page', () => {
    const css = readFileSync(`${dist}/home/home.css`, 'utf8');
    const names = ['top', 'talk', 'assets', 'games', 'edit', 'hands', 'factory', 'review', 'live', 'screens'];
    for (const name of names) {
      const colours = [...css.matchAll(new RegExp(`--hv-${name}: (#[0-9a-f]{6});`, 'g'))].map(([, colour]) => colour);
      expect(new Set(colours).size, name).toBe(2);
    }
  });
});
