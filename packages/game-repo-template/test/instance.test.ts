import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { renderInstanceTemplate } from '../src/index.js';

function file(path: string): string {
  const rendered = renderInstanceTemplate().files.find((entry) => entry.path === path);
  expect(rendered, path).toBeDefined();
  return rendered!.content;
}

describe('renderInstanceTemplate', () => {
  it('renders the instance monorepo workspace and documentation', () => {
    const paths = renderInstanceTemplate().files.map((entry) => entry.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        '.github/pull_request_template.md',
        '.github/workflows/ci.yml',
        '.gitignore',
        'README.md',
        'games/README.md',
        'package.json',
        'packages/README.md',
        'pnpm-lock.yaml',
        'pnpm-workspace.yaml',
        'tsconfig.base.json',
      ]),
    );

    const workspace = parse(file('pnpm-workspace.yaml')) as { packages: string[] };
    expect(workspace.packages).toEqual(['games/*', 'packages/*']);
    expect(file('.github/pull_request_template.md')).toContain('## Related work\n\nReused:\nOverlap:\nVerdict:');
    expect(JSON.parse(file('package.json'))).toMatchObject({
      private: true,
      gameMaker: { instance: true },
      packageManager: 'pnpm@10.33.0',
    });
  });
});

describe('instance ignore rules', () => {
  it('allows game-owned assets and review evidence while ignoring local and generated files', () => {
    const root = mkdtempSync(join(tmpdir(), 'instance-ignore-'));
    execFileSync('git', ['init', '-q'], { cwd: root });
    writeFileSync(join(root, '.gitignore'), file('.gitignore'));
    const ignored = (path: string) => {
      try {
        execFileSync('git', ['check-ignore', '-q', '--no-index', path], { cwd: root });
        return true;
      } catch {
        return false;
      }
    };
    for (const path of [
      'games/blobs/assets/sprites/hero.png',
      'games/blobs/assets/music/theme.mp3',
      'games/blobs/assets/models/hero.glb',
      'games/blobs/art/sheet.png',
      'games/blobs/review/208/sheet-390x844.png',
      'games/blobs/assets.lock.json',
    ]) {
      expect(ignored(path), path).toBe(false);
    }
    for (const path of [
      'games/blobs/shots/tablet/t2.png',
      'games/blobs/node_modules/dependency/icon.png',
      'games/blobs/dist/sprite.png',
      'games/blobs/.gm/cache/icon.png',
      'games/blobs/.pnpm-store/cache.tar',
      'assets-local/review/blobs/208/sheet-390x844.png',
      'games/blobs/assets-local/private.png',
      'games/blobs/public/media/private.png',
      'games/blobs/lineup.png',
      'games/blobs/art/master/fox-gen/takes/take-01.png',
      'games/blobs/art/refs/fox-face.png',
      'games/blobs/art/inbox/fox.png',
      'games/blobs/public/a/hashed.webp',
      'games/blobs/public/assets/manifest.json',
      'games/blobs/assets/sprite/angais-pixel-art-atlas/row.png',
      'other/library/sprite.png',
    ]) {
      expect(ignored(path), path).toBe(true);
    }
    expect(file('games/README.md')).toContain('assets.lock.json');
  });
});

describe('instance workflow', () => {
  it('runs only changed workspace packages on pull requests', () => {
    const workflow = parse(file('.github/workflows/ci.yml')) as {
      jobs: { required: { steps: Array<{ run?: string }> } };
    };
    const runs = workflow.jobs.required.steps.flatMap((step) => (step.run ? [step.run] : []));
    expect(runs).toContain('pnpm install --frozen-lockfile');
    for (const command of ['typecheck', 'test', 'build']) {
      expect(runs).toContain(
        `base="${'${{ github.event.pull_request.base.sha }}'}"\nif [[ "$GITHUB_EVENT_NAME" == "pull_request" ]]; then\n  pnpm --filter "...[$base]" --if-present run ${command}\nelse\n  pnpm -r --if-present run ${command}\nfi\n`,
      );
    }
  });

  it('gates a pull request that changes a game trailer with gm trailer --check', () => {
    const workflow = parse(file('.github/workflows/ci.yml')) as {
      jobs: { required: { steps: Array<{ name?: string; if?: string; run?: string }> } };
    };
    const step = workflow.jobs.required.steps.find((candidate) => candidate.name === 'Check changed trailers');
    expect(step?.if).toBe("github.event_name == 'pull_request'");
    expect(step?.run).toContain(`git diff --name-only --diff-filter=d "$base" HEAD -- 'games/*/**/trailer*.mp4'`);
    expect(step?.run).toContain('pnpm exec gm trailer "$(cut -d/ -f2 <<<"$dir")" --check --dir "$dir"');
  });

  it('checks edited or deleted music records while the trailer MP4 exists', () => {
    const workflow = parse(file('.github/workflows/ci.yml')) as {
      jobs: { required: { steps: Array<{ name?: string; run?: string }> } };
    };
    const step = workflow.jobs.required.steps.find((candidate) => candidate.name === 'Check changed trailers');
    const cwd = mkdtempSync(join(tmpdir(), 'instance-trailer-ci-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    const commit = () => {
      git('add', 'games');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Update fixture');
    };
    try {
      git('init', '-q');
      const dir = 'games/demo/review/1';
      const video = join(cwd, dir, 'trailer-landscape.mp4');
      const music = join(cwd, dir, 'trailer-landscape.music.json');
      mkdirSync(join(cwd, dir), { recursive: true });
      writeFileSync(video, 'picture');
      writeFileSync(music, '{}');
      commit();
      const base = git('rev-parse', 'HEAD');
      const run = step!.run!.replace('${{ github.event.pull_request.base.sha }}', base);
      const check = () =>
        execFileSync('bash', ['-eo', 'pipefail', '-c', `ffprobe() { :; }\npnpm() { printf '%s\\n' "$*"; }\n${run}`], {
          cwd,
          encoding: 'utf8',
        }).trim();
      const expected = `exec gm trailer demo --check --dir ${dir}`;
      expect(check()).toBe('');
      writeFileSync(music, '{"version":1}');
      commit();
      expect(check()).toBe(expected);
      rmSync(music);
      commit();
      expect(check()).toBe(expected);
      rmSync(video);
      commit();
      expect(check()).toBe('');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('checks related work on PR body edits with read-only GitHub access', () => {
    const workflow = parse(file('.github/workflows/ci.yml')) as {
      on: { pull_request: { types: string[] } };
      permissions: Record<string, string>;
      jobs: { required: { steps: Array<{ name?: string; if?: string; run?: string }> } };
    };
    const step = workflow.jobs.required.steps.find((candidate) => candidate.name === 'Check related work');
    expect(step?.if).toBe("github.event_name == 'pull_request'");
    expect(step?.run).toContain('pnpm exec gm work pr-check');
    expect(workflow.permissions).toMatchObject({ issues: 'read', 'pull-requests': 'read' });
    expect(workflow.on.pull_request.types).toContain('edited');
  });

  it('is deterministic', () => {
    expect(renderInstanceTemplate()).toEqual(renderInstanceTemplate());
  });
});
