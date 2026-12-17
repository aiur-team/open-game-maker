import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { publishBuildArgs } from '../src/publish-build-args.js';
import { copyRegularTree } from '../src/publish-cache.js';
import { tempDir } from './helpers.js';

it('preserves publisher build arguments for standalone, shared and npm recipes', () => {
  expect(publishBuildArgs('vite build', true, false)).toEqual(['run', 'build', '--base=./', '--mode=published']);
  expect(publishBuildArgs('vite build --base=/game', true, false)).toEqual(['run', 'build', '--mode=published']);
  expect(publishBuildArgs('vite build --mode=custom', false, false)).toEqual(['run', 'build', '--', '--base=./']);
  expect(publishBuildArgs('custom build', true, true)).toEqual(['run', 'build']);
});

it('copies cache files without following links left by a build', () => {
  const root = tempDir('publish-cache-');
  const source = join(root, 'source');
  const destination = join(root, 'destination');
  mkdirSync(join(source, 'nested'), { recursive: true });
  writeFileSync(join(source, 'nested', 'file.txt'), 'safe');
  symlinkSync(join(source, 'nested', 'file.txt'), join(source, 'link'));
  copyRegularTree(source, destination);
  expect(readFileSync(join(destination, 'nested', 'file.txt'), 'utf8')).toBe('safe');
  expect(existsSync(join(destination, 'link'))).toBe(false);
});
