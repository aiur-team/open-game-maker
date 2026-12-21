import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compareBoard } from '../src/look/board-compare.js';
import { PARITY_LIMITS } from '../src/look/parity-parts.js';
import { boardSource, missingClasses } from '../src/look/board-port.js';
import type { Image } from '../src/look/score.js';

const W = 390,
  H = 844;
function screen(button?: { x: number; y: number; w: number; h: number; colour: number }): Image {
  const pixels = Buffer.alloc(W * H * 3, 24);
  if (button)
    for (let y = button.y; y < button.y + button.h; y++)
      for (let x = button.x; x < button.x + button.w; x++)
        pixels.fill(button.colour, (y * W + x) * 3, (y * W + x) * 3 + 3);
  return { pixels, width: W, height: H };
}

/* Kevin 12-17: #3328 scored 0.08 on a mostly matching dark background and was called a match while its top bar,
   rail and buttons differed. A difference confined to one control must fail the whole screen. */
describe('design compare', () => {
  const board = screen({ x: 10, y: 10, w: 24, h: 24, colour: 240 });
  const build = screen({ x: 350, y: 10, w: 24, h: 24, colour: 240 });

  it('fails a moved control even when the frame mostly matches', () => {
    const report = compareBoard(board, build, ['back button is at the top right, board has it top left']);
    /* The whole-frame average is inside the limit: only the tiles catch it. */
    expect(report.frame.meanColour).toBeLessThan(PARITY_LIMITS.meanColour);
    expect(report.pass).toBe(false);
    expect(report.regions.map((r) => r.where)).toEqual(expect.arrayContaining(['top left', 'top right']));
  });

  it('refuses "none" as the difference list when tiles differ', () => {
    const report = compareBoard(board, build, ['none']);
    expect(report.pass).toBe(false);
    expect(report.errors.join()).toMatch(/says none/);
  });

  it('requires a difference list even for identical screens, and accepts "none" then', () => {
    expect(compareBoard(board, board, undefined).pass).toBe(false);
    expect(compareBoard(board, board, ['none']).pass).toBe(true);
  });

  /* Kevin 12-17: desktop Catalogue lacked its whole filter rail, yet every tile failed on the drifting glow and the
     only region reported was "whole screen", so the worker could not see what was missing. */
  it('names a missing pane apart from a background that only drifts', () => {
    const glow = (lift: number) => {
      const pixels = Buffer.alloc(W * H * 3);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          pixels.fill(20 + lift + Math.round((30 * x) / W), (y * W + x) * 3, (y * W + x) * 3 + 3);
      return { pixels, width: W, height: H } as Image;
    };
    const withRail = glow(0);
    /* A left rail of text-like rows: light 2 px strokes every 8 px over x 0-127, y 130-443. */
    for (let y = 130; y < 448; y += 8)
      for (let dy = 0; dy < 2; dy++)
        for (let x = 0; x < 128; x++) withRail.pixels.fill(230, ((y + dy) * W + x) * 3, ((y + dy) * W + x) * 3 + 3);
    const report = compareBoard(withRail, glow(8), ['filter rail missing']);
    expect(report.pass).toBe(false);
    expect(report.kinds.missing).toBe(40);
    expect(report.regions[0]).toMatchObject({ kind: 'missing', x: 0, y: 128, w: 128, h: 320 });
    expect(report.regions.filter((r) => r.kind !== 'missing').every((r) => r.kind === 'background')).toBe(true);
  });

  it('fails a build at another viewport size', () => {
    const small: Image = { pixels: Buffer.alloc(100 * 100 * 3), width: 100, height: 100 };
    expect(compareBoard(board, small, ['none']).errors[0]).toMatch(/board is 390x844/);
  });
});

/* Ports re-drew boards with their own classes instead of copying the board's markup (#3328). */
describe('design port', () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
  function board() {
    const root = mkdtempSync(join(tmpdir(), 'design-port-'));
    roots.push(root);
    const dir = join(root, 'docs/design/ux-canvas/project');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'glass.css'), '.orb{}');
    writeFileSync(
      join(dir, 'Panel.dc.html'),
      '<html><head><link rel="stylesheet" href="glass.css"></head><body><x-dc><helmet>\n<style>\n.panel{}\n</style>\n</helmet>\n<div class="board"><div class="board-controls"></div>\n<section class="pane dp {{state}}"><button class="orb sm">x</button></section></div>\n</x-dc></body></html>',
    );
    return boardSource(root, 'docs/design/ux-canvas/project/Panel.dc.html');
  }

  it('lists the CSS, markup, stylesheets and screen classes, not the board preview controls', () => {
    const source = board();
    expect(source.style).toEqual({ from: 2, to: 4 });
    expect(source.stylesheets).toEqual(['docs/design/ux-canvas/project/glass.css']);
    expect(source.classes).toEqual(['dp', 'orb', 'pane', 'sm']);
  });

  it('fails a port that does not carry the board classes', () => {
    const source = board();
    expect(
      missingClasses(source, [{ path: 'a.tsx', text: '<div className="pane dp"><button className="orb sm" />' }]),
    ).toEqual([]);
    expect(
      missingClasses(source, [{ path: 'b.tsx', text: '<div className="my-panel"><button className="dp-orb" />' }]),
    ).toEqual(['dp', 'orb', 'pane', 'sm']);
  });
});
