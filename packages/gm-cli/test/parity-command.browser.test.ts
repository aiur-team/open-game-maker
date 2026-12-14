import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { gm } from './helpers.js';

/* Kevin's rule: only a designed size can fail. The artboard is drawn 390 wide, so 844x390 never decides the result. */
/* #2194: Blobs' approved exception sat only in the root inventory, beside a game-local one that lacked it. */
const QUOTE = 'keep the existing blobs';
const exception = {
  id: 'look-versus-design',
  area: 'look',
  question: 'Approve the board design?',
  why: 'Sets the board.',
  options: [{ label: 'Approve', media: 'target.png' }],
  recommendation: 'Approve',
  sources: ['#2194'],
  ticket: null,
  status: 'answered',
  answer: `Approve, ${QUOTE}`,
  answered_at: '2026-12-06',
  parity_exception: { screen: 'board', parts: ['board'], quote: QUOTE },
};

it.each([
  { name: 'passes when 390x844 matches', x: 0, ink: false, rootEntries: [], code: 0 },
  { name: 'fails when 390x844 deviates', x: 3, ink: false, rootEntries: [], code: 1 },
  { name: 'passes art excepted only in the root inventory', x: 0, ink: true, rootEntries: [exception], code: 0 },
  { name: 'fails the same art with no record', x: 0, ink: true, rootEntries: [], code: 1 },
])(
  'skips the undesigned 844x390 and $name',
  async ({ x, ink, rootEntries, code }) => {
    const root = mkdtempSync(join(tmpdir(), 'gm-parity-command-'));
    const game = join(root, 'games', 'demo'),
      dist = join(game, 'dist');
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: root,
        stdio: 'ignore',
      });
    try {
      mkdirSync(join(game, 'review'), { recursive: true });
      mkdirSync(join(dist, 'design'), { recursive: true });
      const site = join(game, 'site');
      mkdirSync(join(site, 'design'), { recursive: true });
      /* A pass needs a verified build, so HEAD must rebuild the dist byte for byte. */
      writeFileSync(join(root, 'package.json'), '{}');
      writeFileSync(join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .: {}\n");
      writeFileSync(join(game, 'package.json'), JSON.stringify({ scripts: { build: 'node build.mjs' } }));
      writeFileSync(
        join(game, 'build.mjs'),
        `import {cpSync} from 'node:fs'; cpSync('site', process.argv[process.argv.indexOf('--outDir') + 1], {recursive: true});`,
      );
      writeFileSync(join(root, '.gitignore'), 'dist/\n');
      writeFileSync(join(game, 'gm.manifest.json'), JSON.stringify({ id: 'demo' }));
      writeFileSync(
        join(game, 'board.html'),
        '<meta name="viewport" content="width=390"><style>body{margin:0;background:red}div{width:40px;height:40px}</style><div data-part="board"></div>',
      );
      await sharp({ create: { width: 390, height: 844, channels: 3, background: 'red' } })
        .png()
        .toFile(join(game, 'target.png'));
      writeFileSync(
        join(game, 'review/decisions.json'),
        JSON.stringify({ screens: { board: { source: 'board.html', target: 'target.png' } } }),
      );
      mkdirSync(join(game, 'docs'), { recursive: true });
      mkdirSync(join(root, 'docs', 'demo'), { recursive: true });
      writeFileSync(join(game, 'docs', 'decisions.json'), '[]');
      writeFileSync(join(root, 'docs', 'demo', 'decisions.json'), JSON.stringify(rootEntries));
      writeFileSync(
        join(site, 'index.html'),
        `<style>body{margin:0;background:red}canvas{display:none}</style>${ink ? '<div style="position:fixed;left:0;top:0;width:40px;height:40px;background:blue"></div>' : ''}<script type="module" src="./main.js"></script>`,
      );
      writeFileSync(join(site, 'design/design.json'), '{}');
      const core = fileURLToPath(new URL('../../sdk/src/core/index.ts', import.meta.url));
      const fixture = fileURLToPath(new URL('../../sdk/src/test/fixtures/counter-game.ts', import.meta.url));
      await build({
        stdin: {
          contents: `import {boot,reportParts} from ${JSON.stringify(core)}; import {createCounterGame} from ${JSON.stringify(fixture)};
      const runtime = await boot(createCounterGame().module,{hostOrigin:new URL(document.referrer).origin,build:'published'});
      reportParts(() => ({board:{x:${x},y:0,w:40,h:40}})); runtime.hooks.ready=true;`,
          resolveDir: game,
          loader: 'ts',
        },
        outfile: join(site, 'main.js'),
        bundle: true,
        format: 'esm',
        platform: 'browser',
        define: { __GM_BUILD__: '"published"' },
        logLevel: 'silent',
      });
      cpSync(site, dist, { recursive: true });
      git('init');
      git('add', '-A');
      git('commit', '-m', 'fixture');
      const run = await gm(
        [
          'design',
          'parity',
          '--game',
          'demo',
          '--screen',
          'board',
          '--dist',
          dist,
          '--sizes',
          '390x844,844x390',
          '--out',
          'shots/parity',
        ],
        { cwd: root },
      );
      expect(run.code, run.out.join('\n')).toBe(code);
      const out = join(game, 'look/parity/board');
      const report = JSON.parse(readFileSync(join(out, 'parity.json'), 'utf8'));
      expect(readFileSync(join(root, 'shots/parity/parity.json'), 'utf8')).toBe(
        readFileSync(join(out, 'parity.json'), 'utf8'),
      );
      expect(report).toMatchObject({
        game: 'demo',
        screen: 'board',
        pass: code === 0,
        buildVerified: true,
        errors: [],
        frames: [{ parts: { board: { pass: code === 0 } }, sheet: 'parity-board-390x844.png' }],
        /* The artboard is drawn 390 wide: landscape is reported, not captured or failed. */
        notDesigned: ['844x390'],
      });
      expect(report.frames).toHaveLength(1);
      const line = run.out.join('\n');
      expect(line).toContain('(skipped, not-designed: 844x390)');
      /* The merge log shows only this line: it must name what failed, or the skipped size reads as the cause. */
      if (code) {
        expect(line).toContain('off design: 390x844');
        expect(line).toContain('on an answered decision in games/demo/docs/decisions.json');
      } else expect(line).not.toContain('off design');
      expect((await sharp(join(out, report.frames[0].sheet)).metadata()).width).toBe(1170);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  300_000,
);
