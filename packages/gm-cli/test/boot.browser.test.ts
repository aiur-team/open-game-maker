import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gm, tempDir } from './helpers.js';

function fixture(body: string, ready = true, after = ''): string {
  const root = tempDir();
  mkdirSync(join(root, 'dist'));
  /* The games host CSP refuses inline scripts, so the fixture loads its scripts from files. */
  writeFileSync(
    join(root, 'dist/index.html'),
    `<!doctype html><style>html,body { margin:0; height:100%; } ${body}</style><script src="./first.js"></script><div></div><script src="./last.js"></script>`,
  );
  writeFileSync(
    join(root, 'dist/first.js'),
    `if (location.search.includes('build=test')) throw Error('published build rejected test mode');
const channel = new MessageChannel();
channel.port1.postMessage(JSON.stringify({v: 1, t: 'ready', payload: {protocol: 1}}));`,
  );
  writeFileSync(
    join(root, 'dist/last.js'),
    `${after}; if (${ready}) window.dispatchEvent(new Event('gm-frame-ready'));`,
  );
  return root;
}

describe('gm check boot', () => {
  it('rejects a uniform frame and accepts a visible frame at both sizes', async () => {
    const blank = await gm(['check', 'boot'], {
      cwd: fixture('body { background: green }', true, "window.createImageBitmap = () => { throw Error('forged'); }"),
    });
    expect(blank.code).toBe(1);
    expect(blank.err.join(' ')).toContain('near-uniform');
    const visible = await gm(['check', 'boot'], {
      cwd: fixture('body { background: green } div { width:100%; height:4%; background:red }'),
    });
    expect(visible.code).toBe(0);
  }, 120_000);

  it('judges a letterboxed dark title by its canvas, and still rejects a blank one', async () => {
    /* RestoreBound's phone frame: a 4:3 canvas on top, the rest page background in the title's own colour. */
    const title = (drawn: boolean, height = 292) =>
      `const canvas = document.createElement('canvas');
canvas.width = 390; canvas.height = ${height};
document.body.prepend(canvas);
const g = canvas.getContext('2d');
g.fillStyle = '#0b0b14'; g.fillRect(0, 0, 390, ${height});
if (${drawn}) { g.fillStyle = '#c8b070'; g.fillRect(95, ${height * 0.4}, 200, 22); g.fillRect(145, ${height * 0.7}, 100, 14); }`;
    const css = 'body { background: #0b0b14 } canvas { display:block; width:100%; height:auto }';
    const dark = await gm(['check', 'boot', '--viewport', 'phone'], { cwd: fixture(css, true, title(true)) });
    expect(dark.err.join(' ')).toBe('');
    expect(dark.code).toBe(0);
    const blank = await gm(['check', 'boot', '--viewport', 'phone'], { cwd: fixture(css, true, title(false)) });
    expect(blank.code).toBe(1);
    expect(blank.err.join(' ')).toMatch(/near-uniform frame \(100\.0%, 100\.0% in the game canvas\)/);
    /* The same drawing on a canvas covering a seventh of the viewport is too little to count as a drawn frame. */
    const strip = await gm(['check', 'boot', '--viewport', 'phone'], { cwd: fixture(css, true, title(true, 120)) });
    expect(strip.code).toBe(1);
    expect(strip.err.join(' ')).toMatch(/near-uniform frame \(98\.\d%\)/);
  }, 120_000);

  it('checks both viewport sizes in the selected build directory', async () => {
    const root = fixture(
      'body { background: green } div { width:50%; height:100%; background:red } @media (min-width:1000px) { div { display:none } }',
    );
    renameSync(join(root, 'dist'), join(root, 'built'));
    const result = await gm(['check', 'boot', '--dist', 'built'], { cwd: root });
    expect(result.code).toBe(1);
    expect(result.err.join(' ')).toContain('tablet-landscape');
    expect(result.err.join(' ')).not.toContain('phone');
  }, 120_000);

  it('rejects a visible build that never signals readiness', async () => {
    const result = await gm(['check', 'boot', '--viewport', 'phone'], {
      cwd: fixture('body { background: green } div { width:50%; height:100%; background:red }', false),
    });
    expect(result.code).toBe(1);
    expect(result.err.join(' ')).toContain('Timeout');
    expect(result.err).toHaveLength(1);
    expect(result.err[0]).toContain('phone');
  }, 120_000);
});
