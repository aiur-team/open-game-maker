import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { publishWork } from '../src/publish-work.js';
import { tempDir } from './helpers.js';

function begin(root: string, name: string) {
  const scratch = join(root, name);
  mkdirSync(scratch);
  return publishWork(root, 'maze', scratch);
}

/* #4760: a release script ends as soon as the game is out, and its publish with it: nothing deleted those folders. */
describe('the files a publish leaves', () => {
  it('deletes those of an ended publish of the same game, never those of a running one', () => {
    const root = tempDir('gm-publish-work-');
    begin(root, 'maze.ended').add(join(root, 'maze-1.tgz'));
    writeFileSync(join(root, 'maze-1.tgz'), 'x');
    const record = join(root, 'maze.ended.run');
    const ended = { ...JSON.parse(readFileSync(record, 'utf8')), pid: spawnSync('true').pid };
    writeFileSync(record, JSON.stringify(ended));
    mkdirSync(join(root, 'maze.running'));
    publishWork(root, 'maze', join(root, 'maze.running'));

    expect(existsSync(join(root, 'maze.ended'))).toBe(false);
    begin(root, 'maze.next');
    expect(readdirSync(root).sort()).toEqual(['maze.next', 'maze.next.run', 'maze.running', 'maze.running.run']);
  });

  it('never follows a record out of the publish folder', () => {
    const root = tempDir('gm-publish-work-');
    const outside = tempDir('gm-publish-outside-');
    writeFileSync(join(root, 'maze.bad.run'), JSON.stringify({ pid: 0, started: 'x', files: [outside, root] }));
    begin(root, 'maze.next');
    expect(existsSync(outside)).toBe(true);
    expect(readdirSync(root)).toContain('maze.next');
  });

  it('deletes its own files at the end, and keeps the ones asked for', () => {
    const root = tempDir('gm-publish-work-');
    const files = begin(root, 'maze.mine');
    mkdirSync(files.add(join(root, 'maze-stage.mine')));
    files.end([join(root, 'maze.mine')]);
    expect(readdirSync(root)).toEqual(['maze.mine']);
  });
});
