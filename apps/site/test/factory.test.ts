import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const page = new JSDOM(readFileSync(`${dist}/index.html`, 'utf8')).window.document;
const sections = [...page.querySelectorAll('.ow-sec')];
const items = (id: string) => [...page.querySelectorAll(`#${id} .ow-parts li`)].map((item) => item.textContent?.trim());

describe('home page', () => {
  it('tells the story in the order the creator asked for (#3747)', () => {
    expect([...page.querySelectorAll('h1')].map((title) => title.textContent)).toEqual([
      'Game Factory that Supports Humans',
    ]);
    expect(page.querySelector('#top .sub')?.textContent).toBe('Humans bring art, agents bring code');
    expect(page.querySelector('#top .ow-cover > img')?.getAttribute('alt')).toBe('Open Game Maker');
    expect(sections.map((section) => [section.id, section.querySelector('h1, h2')?.textContent])).toEqual([
      ['top', 'Game Factory that Supports Humans'],
      ['create', 'Create a game'],
      ['assets', 'Bring your own assets'],
      ['games', 'Pick a game'],
      ['edit', 'Edit while you play'],
      ['editor', 'Get your hands dirty'],
      ['factory', 'Oversee the Software Factory'],
      ['review', 'Continuous review'],
      ['live', 'Play together, live'],
      ['devices', 'Every screen'],
      ['invite', 'Request an Invite'],
    ]);
  });

  it('keeps the bullets the creator named, and at most three per section', () => {
    expect(items('assets')).toContain('Generate assets that match the rest of your game.');
    expect(items('games')).toContain('Import an open source game into the engine and play it from the launcher.');
    expect(items('games')).toContain('Play your games on Steam Deck.');
    for (const list of page.querySelectorAll('.ow-parts')) expect(list.children.length).toBeLessThanOrEqual(3);
  });

  it('shows one device per section, four for the four player match, and several in Every screen', () => {
    expect(sections.map((section) => section.querySelectorAll('.dv-phone, .dv-lap, .dv-tab, .wide').length)).toEqual([
      0, 1, 1, 1, 1, 1, 0, 0, 4, 4, 0,
    ]);
  });

  it('gives every picture words, sizes and lazy loading, and ships each size', () => {
    const pictures = [...page.querySelectorAll('.dv-phone img, .dv-lap img, .dv-tab img, .wide img, .r-opt img')];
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

  it('names the same stages on the belt as in the list for screen readers, once per set of characters', () => {
    const words = (selector: string) => [...page.querySelectorAll(selector)].map((stage) => stage.textContent);
    expect(words('.ow-belt b')).toEqual([...words('.ow-stages li'), ...words('.ow-stages li')]);
  });

  it('gives each section a colour of its own in both modes, the whole rainbow down the page', () => {
    const css = ['1-base', '2-cover-to-edit', '3-editor-to-screens', '4-phone']
      .map((part) => readFileSync(`${dist}/home/home-v4-${part}.css`, 'utf8'))
      .join('\n');
    const names = [
      'top',
      'create',
      'assets',
      'games',
      'edit',
      'editor',
      'factory',
      'review',
      'live',
      'screens',
      'invite',
    ];
    const colour = (pattern: string) => names.map((name) => css.match(new RegExp(pattern.replace('NAME', name)))?.[1]);
    const light = colour('\\.s-NAME \\{\\s*--base: (#[0-9a-f]{6});');
    const dark = colour("\\.ow\\[data-theme='dark'\\] \\.s-NAME \\{\\s*--deep: (#[0-9a-f]{6});");
    expect(new Set(light).size).toBe(names.length);
    expect(new Set(dark).size).toBe(names.length);
    expect(sections.map((section) => section.classList[1])).toEqual(names.map((name) => `s-${name}`));
  });
});

describe('invite form', () => {
  it('ends in the invite form, which the cover links to', () => {
    expect(page.querySelector('main')!.lastElementChild!.id).toBe('invite');
    expect(page.querySelector('#top small a')!.getAttribute('href')).toBe('#invite');
    expect([...page.querySelectorAll('#devices .x-acts a')].map((link) => link.getAttribute('href'))).toEqual([
      '/setup',
    ]);
  });

  /* Netlify reads these out of the page at deploy time; without them the requests go nowhere. */
  it('is a form that Netlify Forms collects, with its spam trap', () => {
    const form = page.querySelector('#invite form')!;
    expect(form.getAttribute('data-netlify')).toBe('true');
    expect(form.getAttribute('method')).toBe('POST');
    /* Without JavaScript the visitor then sees Netlify's own "thank you" page. */
    expect(form.hasAttribute('action')).toBe(false);
    expect(form.querySelector('[name=form-name]')!.getAttribute('value')).toBe(form.getAttribute('name'));
    expect(form.querySelector(`[name=${form.getAttribute('netlify-honeypot')}]`)!.closest('[hidden]')).not.toBeNull();
    expect(form.querySelector('[name=email]')!.getAttribute('type')).toBe('email');
  });
});
