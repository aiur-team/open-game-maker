import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const page = new JSDOM(readFileSync(`${dist}/index.html`, 'utf8')).window.document;

describe('factory landing page', () => {
  it('presents the approved headline and the creation story', () => {
    expect([...page.querySelectorAll('h1')].map((heading) => heading.closest('section')?.id)).toEqual(['splash']);
    expect([...page.querySelectorAll('#splash h1 span')].map((line) => line.textContent)).toEqual([
      'Make open games.',
      'Play open games.',
    ]);
    expect(page.querySelector('.hero h2')?.textContent).toBe('Game Factory that Supports Humans');
    const sections = [...page.querySelectorAll('#splash, .hero, main section[id]')];
    expect(sections.map((section) => [section.id, section.querySelector('h2')?.textContent])).toEqual([
      ['splash', undefined],
      ['top', 'Game Factory that Supports Humans'],
      ['create', 'Create a game'],
      ['factory', 'Software factory'],
      ['editor', 'Get your hands dirty'],
      ['review', 'Continuous review'],
      ['devices', 'Support every device'],
      ['s10', 'Edit while you play'],
      ['s6', 'Play together, live'],
      ['s7', 'Every screen'],
      ['s8', 'Pick a game'],
      ['s9', 'Every asset you own'],
      ['end', undefined],
    ]);
    expect(page.body.textContent).toContain('Curated tools.');
    expect([...page.querySelectorAll('#s10 img')].map((image) => image.getAttribute('src'))).toEqual([
      '/step6-phone-edit.webp',
      '/step6-phone-picks.webp',
      '/step6-desktop-edit.webp',
    ]);
  });

  it('versions the immutable logo URL with the shipped file bytes', () => {
    const logo = readFileSync(`${dist}/hero/logo.webp`);
    const version = createHash('sha256').update(logo).digest('hex').slice(0, 10);
    expect(page.querySelector('nav img')?.getAttribute('src')).toBe(`/hero/logo.webp?v=${version}`);
  });

  it('versions each immutable match capture with its shipped file bytes', () => {
    const script = readFileSync(`${dist}/page/factory.js`, 'utf8');
    for (const file of ['blobs-versus-p1.mp4', 'blobs-versus-p2.mp4']) {
      const capture = readFileSync(`${dist}/captures/${file}`);
      const version = createHash('sha256').update(capture).digest('hex').slice(0, 10);
      expect(script).toContain(`/captures/${file}?v=${version}`);
    }
  });

  it('preserves both destinations and marks the unfinished recording', () => {
    expect(page.querySelector('a[href="/setup"]')).not.toBeNull();
    expect(page.querySelector('a[href="/signin"]')).not.toBeNull();
    expect(page.querySelector('.hero')?.textContent).toContain('Invite only. Request access.');
    expect(page.body.textContent).toContain('Mobile editor loop pending');
  });

  it('ends with the logo and the two requested actions', () => {
    const end = page.querySelector('#end')!;
    expect([...end.children].map((child) => child.className)).toEqual(['ns-mark', 'ns-acts']);
    expect(end.querySelector('img')?.getAttribute('alt')).toBe('Open Game Maker');
    expect([...end.querySelectorAll('a')].map((link) => [link.textContent?.trim(), link.getAttribute('href')])).toEqual(
      [
        ['Try it', '/signin'],
        ['Host it', '/setup'],
      ],
    );
  });

  it('uses the approved multiplayer copy and identifies the footage as a CPU match', () => {
    const duo = page.querySelector('#s6');
    expect(duo?.querySelector('#duo')?.getAttribute('aria-label')).toMatch(/against the CPU/);
    expect([...duo!.querySelectorAll('li')].map((item) => item.textContent?.trim())).toEqual([
      'Rooms for up to 4 players.',
      'Every board in sync.',
      'Drop out, jump back in.',
    ]);
    expect(duo?.textContent).not.toMatch(/\b(?:footage|online)\b/i);
    expect([...duo!.querySelectorAll('video')].map((video) => video.getAttribute('poster'))).toEqual([
      '/factory/canvas/blobs-player-one.jpg',
      '/factory/canvas/blobs-player-two.jpg',
    ]);
  });
});
