import { expect, it } from 'vitest';
import { routeMissingDesign } from './design-route.js';
import type { Source } from './sources.js';

const source: Source = {
  key: 'games',
  checkout: '/games',
  repository: 'example/games',
  aiur: 'aiur',
  decideRepo: 'og',
};

it('routes a screen without a design source back for a design pass', () => {
  const calls: { program: string; args: string[]; cwd: string }[] = [];
  const run = (program: string, args: string[], cwd: string) => {
    calls.push({ program, args, cwd });
    return JSON.stringify({ labels: [{ name: 'role:ui' }, { name: 'design:approved' }] });
  };
  routeMissingDesign(source, 42, 'decide', run);
  expect(calls[1]).toEqual({
    program: 'gh',
    args: [
      'issue',
      'edit',
      '42',
      '--repo',
      'example/games',
      '--add-label',
      'role:design',
      '--remove-label',
      'design:approved',
    ],
    cwd: '/games',
  });
  expect(calls[2]).toEqual({
    program: 'decide',
    args: ['og', '42', expect.stringContaining('design pass')],
    cwd: '/games',
  });
});

it('does not edit labels that already reflect the design pass', () => {
  const calls: string[] = [];
  routeMissingDesign(source, 42, 'decide', (program) => {
    calls.push(program);
    return JSON.stringify({ labels: [{ name: 'role:design' }] });
  });
  expect(calls).toEqual(['gh', 'decide']);
});

it('does not request rework when the design label update fails', () => {
  const calls: string[] = [];
  expect(() =>
    routeMissingDesign(source, 42, 'decide', (program, args) => {
      calls.push(program);
      if (args[1] === 'edit') throw new Error('label update failed');
      return JSON.stringify({ labels: [{ name: 'design:approved' }] });
    }),
  ).toThrow('label update failed');
  expect(calls).toEqual(['gh', 'gh']);
});
