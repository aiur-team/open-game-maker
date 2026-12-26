import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('play game frame sizing', () => {
  it('fills the full fixed viewport without overriding inset: 0 with 100dvh', () => {
    const gameCss = read('./game.css');
    const prototypeCss = read('./game-prototype.css');

    expect(gameCss).toMatch(/\.game-screen\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;/s);
    const baseRule = /\.game-screen\s*\{([^}]*)\}/s.exec(prototypeCss)?.[1];
    expect(baseRule).toBeDefined();
    expect(baseRule).not.toMatch(/\bheight:\s*100dvh\b/);
    expect(prototypeCss).toMatch(/\.game-screen\.is-playing\s*\{[^}]*padding:\s*0;/s);
    expect(prototypeCss).toMatch(/\.game-screen\.is-editing\s*\{[^}]*height:\s*calc\(var\(--screen-h, 100dvh\)/s);
  });
});
