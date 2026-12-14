// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it, onTestFinished } from 'vitest';

import { removeTestTempDir } from '../../../scripts/test/temp-directories.js';

const tool = fileURLToPath(new URL('../../../scripts/source-size.mjs', import.meta.url));
const baselinePath = 'scripts/source-size-allowances.json';
const sourcePath = 'apps/web/src/example.ts';
const componentPath = 'apps/web/src/Screen.tsx';

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
    cwd: root,
    encoding: 'utf8',
  });
}

function repo(files: Record<string, string> = {}, baseline: unknown = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'ogm-source-size-'));
  onTestFinished(() => removeTestTempDir(root));
  git(root, 'init', '-q');
  for (const [file, contents] of Object.entries(files)) write(root, file, contents);
  write(root, baselinePath, JSON.stringify(baseline));
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'base');
  return root;
}

function lint(root: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [tool, ...args], { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  return { code: result.status, out: result.stdout, err: result.stderr };
}

function functionOfSize(name: string, lines: number, result = '1'): string {
  return `export function ${name}() {\n${'  // detail\n'.repeat(lines - 3)}  return ${result};\n}\n`;
}

it('passes files, functions and components exactly at their respective physical line limits', () => {
  const root = repo({
    'apps/web/src/example.css': '/* comment */\r\n'.repeat(500),
    [sourcePath]: functionOfSize('helper', 100).trimEnd(),
    [componentPath]: functionOfSize('Screen', 250, '<div />'),
  });
  const result = lint(root);
  expect(result.code, result.err).toBe(0);
});

it('reports new file, function and component violations with their respective limits', () => {
  const root = repo();
  const cssPath = 'apps/web/src/example.css';
  write(root, cssPath, '/* comment */\n'.repeat(501));
  write(root, sourcePath, functionOfSize('helper', 101));
  write(root, componentPath, functionOfSize('Screen', 251, '<div />'));

  const result = lint(root, '--base', 'HEAD');
  expect(result.code).toBe(1);
  expect(result.err).toContain(`${cssPath} has 501 lines (maximum 500)`);
  expect(result.err).toContain(`${sourcePath}:1 function helper has 101 lines (maximum 100)`);
  expect(result.err).toContain(`${componentPath}:1 component Screen has 251 lines (maximum 250)`);
});

it('uses component budgets for React wrappers, createElement and classes', () => {
  const root = repo({
    [componentPath]: [
      "import { Component as Boundary, createElement as element, memo as wrap } from 'react';",
      'export const Wrapped = wrap(() => {',
      '  // detail\n'.repeat(248).trimEnd(),
      '  return null;',
      '});',
      'export const Compared = wrap(Wrapped, () => {',
      '  // detail\n'.repeat(98).trimEnd(),
      '  return true;',
      '});',
      functionOfSize('Programmatic', 251, "element('div')").trimEnd(),
      'export class Screen extends Boundary {',
      '  render() {',
      '    // detail\n'.repeat(246).trimEnd(),
      '    return <div />;',
      '  }',
      '}',
    ].join('\n'),
  });

  const result = lint(root, '--snapshot');
  expect(result.code, result.err).toBe(0);
  expect(JSON.parse(result.out)).toEqual({
    [componentPath]: {
      lines: 855,
      spans: {
        'component Programmatic': 251,
        'component Screen': 251,
        'component Wrapped': 251,
        'function Compared > wrap callback 2': 101,
      },
    },
  });
});

it('uses the component budget for typed React components and named default exports', () => {
  const root = repo({
    [componentPath]: [
      "import type { FC } from 'react';",
      'const Panel: FC = () => {',
      '  // detail\n'.repeat(99).trimEnd(),
      '  return null;',
      '};',
      functionOfSize('page', 102, '<div />').replace('export function', 'export default function'),
    ].join('\n'),
  });
  const result = lint(root);
  expect(result.code, result.err).toBe(0);
});

it('recognizes typed arrow components and components that return mapped JSX', () => {
  const root = repo({
    [componentPath]: [
      "import type { FC, ReactElement } from 'react';",
      'const Typed = (): ReactElement | null => {',
      '  // detail\n'.repeat(99).trimEnd(),
      '  return null;',
      '};',
      'const Asserted = (() => {',
      '  // detail\n'.repeat(99).trimEnd(),
      '  return null;',
      '}) satisfies FC;',
      functionOfSize('Rows', 102, '[1].map((id) => <div key={id} />)'),
    ].join('\n'),
  });
  const result = lint(root);
  expect(result.code, result.err).toBe(0);
});

it('gives an instance render field the class budget and keeps the nested function budget', () => {
  const root = repo({
    [componentPath]: [
      "import { Component } from 'react';",
      'class Screen extends Component {',
      '  render = () => {',
      functionOfSize('nested', 101, '<div />').replace('export function', 'function').trimEnd(),
      '    return nested();',
      '  };',
      '}',
    ].join('\n'),
  });
  const result = lint(root);
  expect(result.code).toBe(1);
  expect(result.err).toContain('function Screen > render > nested has 101 lines (maximum 100)');
  expect(result.err).not.toContain('function Screen > render has');
});

it('keeps an oversized route callback allowance through edits to another route in the chain', () => {
  const source = `router.get('/first', () => 'before').get('/second', () => {\n${'  // detail\n'.repeat(98)}  return 1;\n});\n`;
  const root = repo({ [sourcePath]: source });
  write(root, baselinePath, lint(root, '--snapshot').out);
  git(root, 'commit', '-qam', 'baseline');
  write(root, sourcePath, source.replace('before', 'edited'));

  const result = lint(root, '--base', 'HEAD');
  expect(result.code, result.err).toBe(0);
});

it('keeps separate size allowances for callbacks to different calls', () => {
  const callbacks = (first: number, second: number) =>
    `values.forEach(() => {\n${'  // detail\n'.repeat(first - 2)}});\n` +
    `values.filter(() => {\n${'  // detail\n'.repeat(second - 2)}});\n`;
  const root = repo({ [sourcePath]: callbacks(121, 90) });
  write(root, baselinePath, lint(root, '--snapshot').out);
  git(root, 'commit', '-qam', 'baseline');
  write(root, sourcePath, callbacks(100, 111));

  const result = lint(root, '--base', 'HEAD');
  expect(result.code).toBe(1);
  expect(result.err).toContain('function values.filter callback 1 has 111 lines (maximum 100)');
});

it.each([
  ['items.map(FIRST);\ngroups.map(SECOND);', 'groups.map callback 1'],
  ['items.map(FIRST);\nitems.map(SECOND);', 'items.map callback 1 (occurrence 2)'],
  ['const result = value.then(FIRST, SECOND);', 'result > value.then callback 2'],
  ["router.get('/items', FIRST, SECOND);", "get('/items') callback 3"],
])('keeps separate allowances for callbacks in %s', (pattern, secondName) => {
  const callback = (lines: number) => `() => {\n${'  // detail\n'.repeat(lines - 2)}}`;
  const source = (first: number, second: number) =>
    pattern.replace('FIRST', callback(first)).replace('SECOND', callback(second));
  const root = repo({ [sourcePath]: source(121, 90) });
  write(root, baselinePath, lint(root, '--snapshot').out);
  git(root, 'commit', '-qam', 'baseline');
  write(root, sourcePath, source(90, 121));

  const result = lint(root, '--base', 'HEAD');
  expect(result.code).toBe(1);
  expect(result.err).toContain(`function ${secondName} has 121 lines (maximum 100)`);
});

it('uses the function budget for callbacks that build a JSX collection', () => {
  const source = `const CARDS = [1].map((id) => {\n${'  // detail\n'.repeat(98)}  return <div key={id} />;\n});\n`;
  const result = lint(repo({ [componentPath]: source }));
  expect(result.code).toBe(1);
  expect(result.err).toContain('function CARDS has 101 lines (maximum 100)');
});

it('passes existing violations and lets them shrink', () => {
  const cssPath = 'apps/web/src/example.css';
  const root = repo(
    { [sourcePath]: functionOfSize('helper', 121), [cssPath]: '/* detail */\n'.repeat(520) },
    { [sourcePath]: { lines: 121, spans: { 'function helper': 121 } }, [cssPath]: { lines: 520, spans: {} } },
  );
  const original = lint(root, '--base', 'HEAD');
  expect(original.code, original.err).toBe(0);

  write(root, sourcePath, functionOfSize('helper', 110));
  write(root, cssPath, '/* detail */\n'.repeat(510));
  const smaller = lint(root, '--base', 'HEAD');
  expect(smaller.code, smaller.err).toBe(0);
});

it('rejects unrelated line growth in a file baselined for a long function', () => {
  const source = functionOfSize('helper', 121);
  const root = repo({ [sourcePath]: source }, { [sourcePath]: { lines: 121, spans: { 'function helper': 121 } } });
  write(root, sourcePath, `${source}// unrelated line\n`);

  const result = lint(root);
  expect(result.code).toBe(1);
  expect(result.err).toContain(`${sourcePath} has 122 lines (maximum 121)`);
});

it('rejects a new long function inside a baselined file whose line count stays flat', () => {
  const root = repo(
    { [sourcePath]: `${functionOfSize('old', 151)}${functionOfSize('newHelper', 90)}` },
    { [sourcePath]: { lines: 241, spans: { 'function old': 151 } } },
  );
  write(root, sourcePath, `${functionOfSize('old', 140)}${functionOfSize('newHelper', 101)}`);

  const result = lint(root);
  expect(result.code).toBe(1);
  expect(result.err).toContain('function newHelper has 101 lines (maximum 100)');
});

it('rejects newly raised baseline entries against the base revision', () => {
  const root = repo(
    { [sourcePath]: functionOfSize('helper', 121) },
    { [sourcePath]: { lines: 121, spans: { 'function helper': 121 } } },
  );
  write(root, sourcePath, functionOfSize('helper', 122));
  write(root, baselinePath, JSON.stringify({ [sourcePath]: { lines: 122, spans: { 'function helper': 122 } } }));

  const result = lint(root, '--base', 'HEAD');
  expect(result.code).toBe(1);
  expect(result.err).toContain('increases the file baseline');
  expect(result.err).toContain('increases the baseline for function helper');
});

it.each([110, 100])('rejects regrowth from a base containing a %i-line shrink', (lines) => {
  const root = repo(
    { [sourcePath]: functionOfSize('helper', lines) },
    { [sourcePath]: { lines: 121, spans: { 'function helper': 121 } } },
  );
  write(root, sourcePath, `${functionOfSize('helper', lines)}// unrelated line\n`);

  const result = lint(root, '--base', 'HEAD');
  expect(result.code).toBe(1);
  expect(result.err).toContain(`${sourcePath} has ${lines + 1} lines (maximum ${lines})`);
});

it.each([true, false])('keeps a superseded reduction with a last successful CI ref of %s', (hasLastGood) => {
  const baseline = { [sourcePath]: { lines: 121, spans: { 'function helper': 121 } } };
  const root = repo({ [sourcePath]: functionOfSize('helper', 121) }, baseline);
  const lastGood = git(root, 'rev-parse', 'HEAD').trim();
  write(root, sourcePath, functionOfSize('helper', 110));
  git(root, 'commit', '-qam', 'reduction');
  write(root, sourcePath, functionOfSize('helper', 111));
  git(root, 'commit', '-qam', 'regrowth');

  write(root, 'README.md', 'unrelated push\n');
  git(root, 'add', 'README.md');
  git(root, 'commit', '-qm', 'unrelated push');
  const result = lint(root, '--base', 'HEAD^', '--baseline-since', hasLastGood ? lastGood : '');
  expect(result.code).toBe(1);
  expect(result.err).toContain(`${sourcePath} has 111 lines (maximum 110)`);
});

it('checks intermediate core batch commits from a synthetic PR merge', () => {
  const baseline = { [sourcePath]: { lines: 121, spans: { 'function helper': 121 } } };
  const root = repo({ [sourcePath]: functionOfSize('helper', 121) }, baseline);
  const base = git(root, 'rev-parse', 'HEAD').trim();
  write(root, sourcePath, functionOfSize('helper', 110));
  git(root, 'commit', '-qam', 'batch reduction');
  write(root, sourcePath, functionOfSize('helper', 111));
  git(root, 'commit', '-qam', 'batch regrowth');
  const batchHead = git(root, 'rev-parse', 'HEAD').trim();
  const prMerge = git(root, 'commit-tree', 'HEAD^{tree}', '-p', base, '-p', batchHead, '-m', 'synthetic merge').trim();
  git(root, 'checkout', '-q', prMerge);

  const result = lint(root, '--base', base, '--baseline-since', base, '--history-head', batchHead);
  expect(result.code).toBe(1);
  expect(result.err).toContain(`${sourcePath} has 111 lines (maximum 110)`);
});

it('accepts only pre-existing violations while introducing the baseline', () => {
  const root = repo({ [sourcePath]: functionOfSize('helper', 121) });
  rmSync(join(root, baselinePath));
  git(root, 'commit', '-qam', 'before source-size baseline');
  const proposed = JSON.parse(lint(root, '--snapshot').out);
  write(root, baselinePath, JSON.stringify(proposed));
  const initial = lint(root, '--base', 'HEAD');
  expect(initial.code, initial.err).toBe(0);

  write(root, sourcePath, functionOfSize('helper', 122));
  write(root, baselinePath, lint(root, '--snapshot').out);
  const expanded = lint(root, '--base', 'HEAD');
  expect(expanded.code).toBe(1);
  expect(expanded.err).toContain(`${sourcePath} increases the file baseline`);
  expect(expanded.err).toContain(`${sourcePath} increases the baseline for function helper`);
});
