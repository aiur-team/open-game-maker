import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { gm, tempDir } from './helpers.js';
import { run } from '../src/cli.js';
import { captureScratch } from '../src/commands/look/shell.js';
import { buildForkSnapshot } from '../src/fork-build.js';
import { checkPlayArea, verifyBuildArgs } from '../src/play-area-check.js';
import type { GmContext } from '../src/command.js';

vi.mock('../src/fork-build.js', async (original) => ({
  ...(await original<typeof import('../src/fork-build.js')>()),
  buildForkSnapshot: vi.fn(),
}));

const capture = vi.hoisted(() => ({
  calls: [] as string[][],
  fail: false,
  timeout: false,
  screenshotTimeout: false,
  softwareTimeout: false,
  smallBoard: false,
  undeclared: false,
  distortion: false,
  hud: false,
  fractionalPixels: false,
  missingPixels: false,
}));
vi.mock('../src/commands/capture/shell.js', async (original) => {
  const actual = await original<typeof import('../src/commands/capture/shell.js')>();
  return {
    ...actual,
    runChild: async (cwd: string, args: string[]) => {
      if (args[0] === 'run') {
        try {
          execFileSync('pnpm', args, { cwd, stdio: 'ignore' });
          return 0;
        } catch {
          return 1;
        }
      }
      capture.calls.push(args);
      if (capture.timeout) return 3;
      if (capture.screenshotTimeout && (args[6] === '0' || capture.softwareTimeout)) return 42;
      if (capture.fail) return 1;
      const out = args[2]!;
      for (const size of ['390x844', '844x390', '820x1180', '1180x820', '1920x1080']) {
        for (const prefix of ['play', 'menu', 'ingame', 'edit'])
          writeFileSync(join(out, `${prefix}-${size}.png`), prefix);
        writeFileSync(join(out, `motion-${size}.mp4`), 'video');
      }
      writeFileSync(
        join(out, 'play-area.json'),
        JSON.stringify(
          ['390x844', '844x390', '820x1180', '1180x820', '1920x1080'].flatMap((viewport) =>
            [
              'play',
              ...((JSON.parse(args[3]!) as string[]).length ? ['ingame'] : []),
              'menu',
              ...(args[4] === '1' ? ['edit'] : []),
            ].map((screen) => ({
              viewport,
              screen,
              ...(capture.undeclared
                ? { ok: false, error: 'not declared' }
                : {
                    fill: capture.smallBoard && viewport === '1180x820' ? 0.61 : 0.95,
                    offset: 0,
                    ok: !(capture.smallBoard && viewport === '1180x820'),
                  }),
            })),
          ),
        ),
      );
      writeFileSync(
        join(out, 'image-distortion.json'),
        JSON.stringify(
          capture.distortion
            ? [
                {
                  element: '#button',
                  file: 'button.png',
                  natural: 3,
                  drawn: 1,
                  viewport: '390x844',
                  screen: 'play',
                },
              ]
            : [],
        ),
      );
      writeFileSync(
        join(out, 'pixel-scale-unchecked.json'),
        JSON.stringify(
          capture.missingPixels ? [{ viewport: '390x844', screen: 'play', reason: 'no visible canvas' }] : [],
        ),
      );
      writeFileSync(
        join(out, 'pixel-scales.json'),
        JSON.stringify(
          capture.fractionalPixels ? [{ viewport: '390x844', screen: 'play', x: 3.5, y: 3.5, ok: false }] : [],
        ),
      );
      writeFileSync(
        join(out, 'hud.json'),
        JSON.stringify(
          capture.hud ? [{ viewport: '390x844', screen: 'play', problem: 'text "Score" is 11.0 px, below 16 px' }] : [],
        ),
      );
      return 0;
    },
  };
});

describe('gm look shell', () => {
  it('builds instrumented Vite games or uses their verification script', () => {
    expect(verifyBuildArgs('tsc --noEmit && vite build --mode published')).toEqual(['run', 'build', '--mode', 'draft']);
    expect(verifyBuildArgs('custom build', 'custom draft')).toEqual(['run', 'build:verify']);
    expect(() => verifyBuildArgs('custom build', 'gm build')).toThrow('nonrecursive');
  });

  it('captures the isolated npm play-area build and keeps the prior dist', async () => {
    const root = tempDir();
    try {
      execFileSync('git', ['-C', root, 'init', '-q']);
      writeFileSync(join(root, 'package.json'), '{"scripts":{"build":"node build.mjs"}}');
      writeFileSync(join(root, 'package-lock.json'), '{}');
      writeFileSync(join(root, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
      mkdirSync(join(root, 'dist'));
      writeFileSync(join(root, 'dist/index.html'), 'old');
      const builder = vi.mocked(buildForkSnapshot);
      builder.mockImplementationOnce(async (_game, _env, output) => {
        mkdirSync(join(output, 'design'), { recursive: true });
        writeFileSync(join(output, 'index.html'), 'new');
        writeFileSync(join(output, 'design/design.json'), '{}');
        return undefined;
      });

      const result = await checkPlayArea({ config: { runtimeDir: root }, env: {} } as GmContext, root);
      expect(result.ok).toBe(true);
      const build = builder.mock.calls[0]!;
      expect(build).toEqual([root, expect.anything(), expect.stringContaining(join(root, '.gm/tmp/')), 600_000, 'npm']);
      expect(capture.calls.at(-1)?.[1]).toBe(build[2]);
      expect(existsSync(build[2])).toBe(false);
      expect(readFileSync(join(root, 'dist/index.html'), 'utf8')).toBe('old');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('runs a standalone pnpm verification script in the fork sandbox and restores its prior dist', async () => {
    const root = tempDir();
    try {
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({ scripts: { build: 'vite build', 'build:verify': 'node verify.cjs' } }),
      );
      mkdirSync(join(root, 'dist'));
      writeFileSync(join(root, 'dist/index.html'), 'previous production build');
      const builder = vi.mocked(buildForkSnapshot);
      builder.mockClear();
      builder.mockImplementationOnce(async (_game, _env, output) => {
        expect(readFileSync(join(root, 'dist/index.html'), 'utf8')).toBe('previous production build');
        mkdirSync(join(output, 'design'), { recursive: true });
        writeFileSync(join(output, 'index.html'), 'verification build');
        writeFileSync(join(output, 'design/design.json'), '{}');
        return undefined;
      });

      const result = await checkPlayArea({ config: { runtimeDir: root }, env: {} } as GmContext, root, true);
      expect(result).toMatchObject({ ok: true });
      const build = builder.mock.calls[0]!;
      expect(build).toEqual([
        root,
        expect.anything(),
        expect.stringContaining(join(root, '.gm/tmp/')),
        600_000,
        'pnpm',
        ['run', 'build:verify'],
      ]);
      expect(capture.calls.at(-1)?.[1]).toBe(build[2]);
      expect(existsSync(build[2])).toBe(false);
      expect(readFileSync(join(root, 'dist/index.html'), 'utf8')).toBe('previous production build');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses game play-area configuration with explicit flags taking precedence', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'build/web/design'), { recursive: true });
    writeFileSync(join(root, 'build/web/index.html'), 'game');
    writeFileSync(join(root, 'build/web/design/design.json'), '{}');
    writeFileSync(
      join(root, 'gm.manifest.json'),
      JSON.stringify({ playArea: { tap: 'Play>Start', minFill: 0.8, maxOffset: 0.1 } }),
    );
    try {
      const result = await gm(['look', 'shell', '--dist', 'build/web', '--out', 'shots', '--min-fill', '0.7'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: root },
      });
      expect(result.code).toBe(0);
      expect(capture.calls.at(-1)?.[3]).toBe('["Play","Start"]');
      expect(JSON.parse(capture.calls.at(-1)![8]!)).toEqual({ minFill: 0.7, maxOffset: 0.1, skip: false });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  /* #1281: agents verify through the slice a review plays, which starts past the title and its configured taps. */
  it('starts the capture in a scenario without the title journey', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ playArea: { tap: 'Play>Start' } }));
    try {
      const options = { cwd: root, env: { XDG_RUNTIME_DIR: root } };
      const result = await gm(
        ['look', 'shell', '--dist', 'dist', '--out', 'shots', '--scenario', 'town/lantern-dusk'],
        options,
      );
      expect(result.code).toBe(0);
      expect(capture.calls.at(-1)?.[3]).toBe('[]');
      expect(capture.calls.at(-1)?.[9]).toBe('town/lantern-dusk');
      const invalid = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots', '--scenario', '../x'], options);
      expect(invalid.err.join('\n')).toContain('invalid scenario name');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps the tap journey when board measurement is disabled', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ playArea: { disabled: true, tap: 'Play>Start' } }));
    try {
      const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: root },
      });
      expect(result.code).toBe(0);
      expect(capture.calls.at(-1)?.[3]).toBe('["Play","Start"]');
      expect(JSON.parse(capture.calls.at(-1)![8]!)).toMatchObject({ skip: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('fails capture when a pixel canvas has a fractional scale', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    capture.fractionalPixels = true;
    try {
      const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: root },
      });
      expect(result.code).toBe(1);
      expect(result.out.join('\n')).toContain('pixel scale: 3.500 × 3.500 at 390x844 (play): fail');
    } finally {
      capture.fractionalPixels = false;
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('fails and returns the unchecked reason as JSON when no declared canvas is visible', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    capture.missingPixels = true;
    try {
      const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots', '--json'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: root },
      });
      expect(result.code).toBe(1);
      expect(JSON.parse(result.out.join('\n')).pixelScaleUnchecked).toEqual([
        { viewport: '390x844', screen: 'play', reason: 'no visible canvas' },
      ]);
    } finally {
      capture.missingPixels = false;
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('reports a small board without failing the capture', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    capture.smallBoard = true;
    try {
      const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: root },
      });
      expect(result.code).toBe(0);
      expect(result.out.join('\n')).toContain('board fill 0.61 at 1180x820');
    } finally {
      capture.smallBoard = false;
      capture.distortion = false;
      capture.hud = false;
      capture.undeclared = false;
      capture.screenshotTimeout = false;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails gm check for a small board and names its viewport', async () => {
    const workspace = tempDir();
    const root = join(workspace, 'games', 'demo');
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    writeFileSync(join(root, 'gm.manifest.json'), '{}');
    cpSync(join(root, 'dist'), join(root, 'source'), { recursive: true });
    writeFileSync(
      join(root, 'build.cjs'),
      "const fs = require('node:fs'); fs.cpSync('source', 'dist', { recursive: true }); fs.writeFileSync('dist/index.html', 'draft');",
    );
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'node build.cjs' } }));
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: workspace });
    git('init', '-q');
    git('add', 'games/demo/gm.manifest.json');
    git('commit', '-qm', 'fixture');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    capture.smallBoard = true;
    try {
      const result = await gm(['check'], { cwd: root, env: { ...process.env, XDG_RUNTIME_DIR: root } });
      expect(result.code).toBe(1);
      expect(result.err.join('\n')).toContain('board fill 0.61 at 1180x820');
      expect(readFileSync(join(root, 'dist/index.html'), 'utf8')).toBe('game');
      capture.smallBoard = false;
      capture.distortion = true;
      const stretched = await gm(['check'], { cwd: root, env: { ...process.env, XDG_RUNTIME_DIR: root } });
      expect(stretched.code).toBe(1);
      expect(stretched.err.join('\n')).toContain('image distortion: #button button.png');
      capture.distortion = false;
      capture.hud = true;
      const unreadable = await gm(['check'], { cwd: root, env: { ...process.env, XDG_RUNTIME_DIR: root } });
      expect(unreadable.code).toBe(1);
      expect(unreadable.err.join('\n')).toContain('hud: text "Score" is 11.0 px, below 16 px at 390x844 (play): fail');
      capture.hud = false;
      capture.undeclared = true;
      const missing = await gm(['check'], { cwd: root, env: { ...process.env, XDG_RUNTIME_DIR: root } });
      expect(missing.code).toBe(1);
      expect(missing.err.join('\n')).toContain('play area: not declared');
      capture.undeclared = false;
      capture.smallBoard = false;
      capture.distortion = false;
      capture.screenshotTimeout = true;
      const retry = await gm(['check', '--json', '--fields', 'ok'], {
        cwd: root,
        env: { ...process.env, XDG_RUNTIME_DIR: root },
      });
      expect(JSON.parse(retry.out.join('\n')).playArea.ok).toBe(true);
      capture.screenshotTimeout = false;
      writeFileSync(join(root, 'build.cjs'), '// no output');
      const stale = await gm(['check'], { cwd: root, env: { ...process.env, XDG_RUNTIME_DIR: root } });
      expect(stale.code).toBe(1);
      expect(stale.err.join('\n')).toContain('game build is missing index.html');
      expect(readFileSync(join(root, 'dist/index.html'), 'utf8')).toBe('game');
      writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'gm build' } }));
      const recursive = await gm(['check'], { cwd: root, env: { ...process.env, XDG_RUNTIME_DIR: root } });
      expect(recursive.err.join('\n')).toContain('nonrecursive game build script');
    } finally {
      capture.smallBoard = false;
      capture.distortion = false;
      capture.undeclared = false;
      capture.screenshotTimeout = false;
      rmSync(workspace, { recursive: true, force: true });
    }
  }, 180_000);
  it('uses the workspace for scratch when the system temporary directory is unavailable', () => {
    const root = tempDir();
    const scratch = captureScratch(root, join(root, 'missing'));
    try {
      expect(scratch.local).toBe(true);
      expect(scratch.path.startsWith(join(root, '.gm-look-shell-'))).toBe(true);
      expect(existsSync(scratch.path)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps a configured shared capture slot when scratch falls back to the workspace', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = join(root, 'missing');
    try {
      const code = await run(['look', 'shell', '--dist', 'dist', '--out', 'shots'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: join(root, 'shared') },
        out: () => {},
        err: () => {},
      });
      expect(code).toBe(0);
      expect(existsSync(join(root, 'shared/ogm-verify/slot-0.lock'))).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('uses workspace slots when both configured runtime and system scratch are unavailable', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    writeFileSync(join(root, 'not-a-directory'), '');
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = join(root, 'not-a-directory');
    try {
      const code = await run(['look', 'shell', '--dist', 'dist', '--out', 'shots'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: join(root, 'not-a-directory') },
        out: () => {},
        err: () => {},
      });
      expect(code).toBe(0);
      expect(existsSync(join(root, '.gm-verify-runtime/ogm-verify/slot-0.lock'))).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('retries a stalled GPU screenshot with software rendering', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    capture.calls.length = 0;
    capture.screenshotTimeout = true;
    try {
      const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: root },
      });
      expect(result.code).toBe(0);
      expect(capture.calls.map((args) => args[6])).toEqual(['0', '1']);
      expect(result.err.join('\n')).toContain('retrying all views with SwiftShader');
      expect(existsSync(join(root, 'shots/play-1180x820.png'))).toBe(true);
    } finally {
      capture.screenshotTimeout = false;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns the timeout exit code when software capture also stalls', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    capture.screenshotTimeout = true;
    capture.softwareTimeout = true;
    try {
      const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: root },
      });
      expect(result.code).toBe(3);
    } finally {
      capture.screenshotTimeout = false;
      capture.softwareTimeout = false;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('explains a browser timeout', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    capture.timeout = true;
    try {
      const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: root },
      });
      expect(result.code).toBe(3);
      expect(result.err.join('\n')).toContain('timed out while running the browser');
    } finally {
      capture.timeout = false;
    }
  }, 60_000);

  it('captures the requested sequence, editor and video and replaces old output', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    mkdirSync(join(root, 'shots'));
    writeFileSync(join(root, 'shots/play-390x844.png'), 'old');
    const result = await gm(
      ['look', 'shell', '--dist', 'dist', '--out', 'shots', '--tap', 'Play>Endless', '--edit', '--mp4'],
      { cwd: root, env: { XDG_RUNTIME_DIR: root } },
    );
    expect(result.code).toBe(0);
    expect(capture.calls.at(-1)?.slice(3, 6)).toEqual(['["Play","Endless"]', '1', '1']);
    expect(readFileSync(join(root, 'shots/play-390x844.png'), 'utf8')).toBe('play');
    expect(existsSync(join(root, 'shots/edit-1180x820.png'))).toBe(true);
    expect(existsSync(join(root, 'shots/motion-1180x820.mp4'))).toBe(true);
  });

  it('leaves prior stills intact when capture fails', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    mkdirSync(join(root, 'shots'));
    writeFileSync(join(root, 'shots/play-390x844.png'), 'old');
    capture.fail = true;
    try {
      const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots'], {
        cwd: root,
        env: { XDG_RUNTIME_DIR: root },
      });
      expect(result.code).toBe(1);
      expect(readFileSync(join(root, 'shots/play-390x844.png'), 'utf8')).toBe('old');
    } finally {
      capture.fail = false;
    }
  });

  it('writes through an explicitly selected shared-library symlink', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    mkdirSync(join(root, 'library'));
    symlinkSync(join(root, 'library'), join(root, 'assets-local'));
    const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'assets-local/review/ticket', '--json'], {
      cwd: root,
      env: { XDG_RUNTIME_DIR: root },
    });
    expect(result.code).toBe(0);
    expect(readFileSync(join(root, 'library/review/ticket/play-390x844.png'), 'utf8')).toBe('play');
    expect(JSON.parse(result.out.join('\n'))).toMatchObject({ files: expect.arrayContaining(['play-390x844.png']) });
  });

  it('restores earlier captures when an output path prevents publication', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    mkdirSync(join(root, 'shots/menu-1180x820.png'), { recursive: true });
    writeFileSync(join(root, 'shots/play-390x844.png'), 'old');
    const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots'], {
      cwd: root,
      env: { XDG_RUNTIME_DIR: root },
    });
    expect(result.code).toBe(1);
    expect(readFileSync(join(root, 'shots/play-390x844.png'), 'utf8')).toBe('old');
  });

  it('rejects a second capture using the same output directory', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    mkdirSync(join(root, 'shots/.gm-shell-lock'), { recursive: true });
    const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots'], { cwd: root });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('another capture owns');
  });

  it('passes input steps to the runner and rejects malformed sequences', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'dist/design'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), 'game');
    writeFileSync(join(root, 'dist/design/design.json'), '{}');
    const options = { cwd: root, env: { XDG_RUNTIME_DIR: root } };
    const input = 'key:ArrowLeft,wait:200,tap:10:20,key:Space';
    expect((await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots', '--input', input], options)).code).toBe(0);
    expect(capture.calls.at(-1)?.[10]).toBe(input);
    expect((await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots', '--input', 'wait:-1'], options)).code).toBe(
      2,
    );
  });

  it('rejects empty steps in a tap sequence', async () => {
    const result = await gm(['look', 'shell', '--dist', 'dist', '--out', 'shots', '--tap', 'Play>>Endless']);
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('empty tap target');
  });
});
