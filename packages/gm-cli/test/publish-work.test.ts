import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { publishWork } from '../src/publish-work.js';
import { tempDir } from './helpers.js';

const begin = (root: string) => publishWork(root, 'maze');

/* #4760: a release script ends as soon as the game is out, and its publish with it: nothing deleted those folders. */
describe('the files a publish leaves', () => {
  it('deletes those of an ended publish of the same game, never those of a running one', () => {
    const root = tempDir('gm-publish-work-');
    const running = begin(root);
    const ended = begin(root);
    const archive = ended.add(join(root, 'maze-1.tgz'));
    writeFileSync(archive, 'x');
    const record = `${ended.scratch}.run`;
    writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), pid: spawnSync('true').pid }));

    begin(root);

    expect([ended.scratch, archive, record].filter(existsSync)).toEqual([]);
    expect(existsSync(running.scratch)).toBe(true);
  });

  it('never follows a record out of the publish folder', () => {
    const root = tempDir('gm-publish-work-');
    const outside = tempDir('gm-publish-outside-');
    writeFileSync(join(root, 'maze.bad.run'), JSON.stringify({ pid: 0, started: 'x', files: [outside, root] }));
    expect(existsSync(begin(root).scratch)).toBe(true);
    expect(existsSync(outside)).toBe(true);
  });

  it('deletes its own files once at the end, and keeps the ones asked for', () => {
    const root = tempDir('gm-publish-work-');
    const files = begin(root);
    mkdirSync(files.add(join(root, 'maze-stage.mine')));
    expect([files.end([files.scratch]), files.end()]).toEqual([true, false]);
    expect(readdirSync(root)).toEqual([basename(files.scratch)]);
  });
});
