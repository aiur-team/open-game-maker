import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { sha256 } from '../../../scripts/design/public-copy.mjs';

const hook = resolve(import.meta.dirname, '../../../scripts/design/publish-hook.mjs');
const settings = resolve(import.meta.dirname, '../../../.claude/settings.json');
const CANVAS = '0d5eaafa-dcd2-4b92-bc25-5eec8d726be9';
const NEW = 'aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb';
let box: string;
let clone: string;

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });
// eslint-disable-next-line no-restricted-properties -- the fake gh sits in front of the real PATH (git, node)
const inherited = process.env;
const env = () => ({
  ...inherited,
  OGM_DESIGN_ROOT: clone,
  PATH: `${join(box, 'bin')}:${inherited.PATH ?? ''}`,
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
});
function put(root: string, path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  return join(root, path);
}
/** What Claude Code sends the hook, in the shape recorded from a real publish on 2026-12-22. */
const event = (tool: string, input: object, slug: string, version = '1797957229-b0bf') => ({
  hook_event_name: 'PostToolUse',
  session_id: 'session-1',
  tool_name: `mcp__claude-artifacts__${tool}`,
  tool_input: { slug, ...input },
  tool_response: [
    { type: 'text', text: JSON.stringify({ slug, version, title: 'Menu', url: `https://claude.ai/artifact/${slug}` }) },
    { type: 'text', text: 'When you tell the user, say you created or updated the artifact.' },
  ],
});
const run = (input: object, ...args: string[]) =>
  spawnSync('node', [hook, ...args], { input: JSON.stringify(input), encoding: 'utf8', env: env() });
const stop = () => run({ hook_event_name: 'Stop', session_id: 'session-1' });
const landed = (path: string) => git(join(box, 'origin.git'), 'show', `design/published:${path}`);

beforeEach(() => {
  box = mkdtempSync(join(tmpdir(), 'design-publish-'));
  clone = join(box, 'clone');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(box, 'origin.git')]);
  execFileSync('git', ['clone', '-q', join(box, 'origin.git'), clone], { stdio: 'ignore' });
  put(clone, 'prototypes/ui/own-pictures.json', '{}');
  const source = { title: 'Canvas', url: 'https://claude.ai/artifact/short', canvas: 'canvas', version: '100-old' };
  put(clone, 'prototypes/ui/sources.json', JSON.stringify({ [CANVAS]: source }));
  put(clone, 'canvas/project/Menu.dc.html', '<b>one</b>');
  git(clone, 'checkout', '-q', '-B', 'main');
  git(clone, 'add', '.');
  spawnSync('git', ['commit', '-q', '-m', 'start'], { cwd: clone, env: env() });
  git(clone, 'push', '-q', 'origin', 'main');
  chmodSync(put(box, 'bin/gh', '#!/bin/sh\n[ "$2" = list ] || echo https://github.com/o/r/pull/7\n'), 0o755);
});
afterEach(() => rmSync(box, { recursive: true, force: true }));

test('the repository runs the hook after every artifact call and before a session stops', () => {
  const { hooks } = JSON.parse(readFileSync(settings, 'utf8')) as {
    hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]>;
  };
  for (const name of ['PostToolUse', 'Stop', 'SubagentStop'])
    expect(hooks[name]?.[0]?.hooks[0]?.command).toContain('scripts/design/publish-hook.mjs');
  const matcher = new RegExp(`^(?:${hooks.PostToolUse?.[0]?.matcher ?? ''})$`);
  for (const tool of ['Artifact', 'mcp__claude-artifacts__publish_files', 'mcp__claude-artifacts__edit_version'])
    expect(matcher.test(tool)).toBe(true);
});

test('a board published to a known canvas is on the pull request, and the session may stop', () => {
  const path = put(box, 'work/Menu.dc.html', '<b>two</b>');
  const files = [{ as: 'project/Menu.dc.html', path }];
  const result = run(event('publish_files', { files }, CANVAS));
  expect(result.stderr).toBe('');
  expect(result.stdout).toContain('pull/7');
  expect(landed('canvas/project/Menu.dc.html')).toBe('<b>two</b>');
  expect(landed('prototypes/ui/sources.json')).toContain('1797957229-b0bf');
  expect(git(clone, 'status', '--short')).toBe('');
  expect(stop().stdout).toBe('');
});

test('a small edit is applied to the copy in the repository', () => {
  const edits = [{ old_text: 'one', new_text: 'three' }];
  expect(run(event('edit_version', { path: 'project/Menu.dc.html', edits }, CANVAS)).status).toBe(0);
  expect(landed('canvas/project/Menu.dc.html')).toBe('<b>three</b>');
});

test('an unknown artifact is refused until the session says which screen it is', () => {
  const published = run(event('publish_version', { content: '<!doctype html><p>menu</p>' }, NEW));
  expect(published.status).toBe(2);
  expect(published.stderr).toContain(`take ${NEW} <screen-name>`);
  expect(JSON.parse(stop().stdout)).toMatchObject({ decision: 'block' });
  expect(run({}, 'take', NEW, 'menu').status).toBe(0);
  expect(landed('prototypes/ui/menu/prototype.html')).toContain('<p>menu</p>');
  expect(stop().stdout).toBe('');
  expect(run(event('publish_version', { content: '<!doctype html><p>newer</p>' }, NEW)).status).toBe(0);
  expect(landed('prototypes/ui/menu/prototype.html')).toContain('<p>newer</p>');
});

test('an artifact that is no app screen is asked about once', () => {
  const report = event('publish_version', { content: '<!doctype html><p>report</p>' }, NEW);
  expect(run(report).status).toBe(2);
  run({}, 'skip', NEW);
  expect(run(report).status).toBe(0);
  expect(stop().stdout).toBe('');
});

test('a design that could not be pushed is an error, holds the session, and lands on retry', () => {
  git(clone, 'remote', 'set-url', '--push', 'origin', join(box, 'gone.git'));
  const path = put(box, 'work/Menu.dc.html', '<b>two</b>');
  const result = run(event('publish_files', { files: [{ as: 'project/Menu.dc.html', path }] }, CANVAS));
  expect(result.status).toBe(2);
  expect(result.stderr).toContain('NOT in the repository');
  expect(JSON.parse(stop().stdout).reason).toContain('retry');
  git(clone, 'remote', 'set-url', '--push', 'origin', join(box, 'origin.git'));
  expect(run({}, 'retry').status).toBe(0);
  expect(landed('canvas/project/Menu.dc.html')).toBe('<b>two</b>');
});

test('a change the hook cannot see is fetched: only files the repository never had are asked for', () => {
  put(clone, 'canvas/project/Menu.dc.html', '<b>repo is ahead</b>');
  spawnSync('git', ['commit', '-qam', 'ahead'], { cwd: clone, env: env() });
  git(clone, 'push', '-q', 'origin', 'main');
  expect(run(event('db_write', { writes: [] }, CANVAS)).stderr).toContain(`Call list_files for ${CANVAS}`);
  const listing = event('list_files', {}, CANVAS);
  const files = [
    { path: 'project/Menu.dc.html', sha256: sha256(Buffer.from('<b>one</b>')) },
    { path: 'project/New.dc.html', sha256: sha256(Buffer.from('<i>new</i>')) },
  ];
  listing.tool_response = [{ type: 'text', text: JSON.stringify({ slug: CANVAS, version: 'v9', files }) }];
  const asked = run(listing);
  expect(asked.stderr).toContain('project/New.dc.html');
  expect(asked.stderr).not.toContain('project/Menu.dc.html');
  const paths = ['project/New.dc.html'];
  const read = (text: string) => {
    const file = put(box, 'saved/New.dc.html', text);
    const uri = `artifact://${CANVAS}/${paths[0]}`;
    const answer = event('read_file', { paths }, CANVAS);
    answer.tool_response = [
      { type: 'text', text: JSON.stringify({ files: [{ uri, path: paths[0] }], slug: CANVAS, version: 'v9' }) },
      {
        type: 'text',
        text: `[Resource from claude-artifacts at ${uri}] Binary content (text/html, 1KB) saved to ${file}`,
      },
    ];
    return answer;
  };
  run(read('<i>cut off'));
  expect(JSON.parse(stop().stdout).reason).toContain('project/New.dc.html');
  expect(run(read('<i>new</i>')).status).toBe(0);
  expect(landed('canvas/project/New.dc.html')).toBe('<i>new</i>');
  expect(landed('canvas/project/Menu.dc.html')).toBe('<b>repo is ahead</b>');
});

test('a page whose text came back inside the tool wrapper is saved as it is', () => {
  run(event('publish_version', { content: '<!doctype html><p>a</p>' }, NEW));
  run({}, 'take', NEW, 'menu');
  const edits = [{ old_text: 'not there', new_text: 'x' }];
  expect(run(event('edit_version', { edits }, NEW)).stderr).toContain('Call read_file now');
  const read = event('read_artifact', {}, NEW);
  const tag = 'untrusted-document-0123456789ab';
  read.tool_response = [
    { type: 'text', text: JSON.stringify({ slug: NEW, version: 'v9', total_lines: 1 }) },
    { type: 'text', text: `<${tag}><!doctype html><p>b</p></${tag}>` },
  ];
  expect(run(read).status).toBe(0);
  expect(landed('prototypes/ui/menu/prototype.html')).toContain('<p>b</p>');
});

test('a board that differs only by the ids of its pictures stays as it is, and a new picture is a grey box', () => {
  const [ours, theirs] = ['a'.repeat(32), 'b'.repeat(32)];
  put(clone, 'canvas/project/Menu.dc.html', `<img src="/_blob/${ours}"><b>one</b>`);
  spawnSync('git', ['commit', '-qam', 'picture'], { cwd: clone, env: env() });
  git(clone, 'push', '-q', 'origin', 'main');
  const publish = (html: string) => {
    const path = put(box, 'work/Menu.dc.html', html);
    return run(event('publish_files', { files: [{ as: 'project/Menu.dc.html', path }] }, CANVAS));
  };
  expect(publish(`<img src="/_blob/${theirs}"><b>one</b>`).status).toBe(0);
  expect(landed('canvas/project/Menu.dc.html')).toContain(ours);
  expect(publish(`<img src="/_blob/${theirs}"><b>two</b>`).status).toBe(0);
  expect(landed('canvas/project/Menu.dc.html')).toContain('<b>two</b>');
  expect(landed(`canvas/_blob/${theirs}`)).toContain('grey box');
});

test('a board corrected here since the last comparison is reported, not overwritten', () => {
  run(event('db_write', { writes: [] }, CANVAS));
  const listing = event('list_files', {}, CANVAS);
  const files = [{ path: 'project/Menu.dc.html', sha256: sha256(Buffer.from('<b>changed on the canvas</b>')) }];
  listing.tool_response = [{ type: 'text', text: JSON.stringify({ slug: CANVAS, version: 'v9', files }) }];
  expect(run(listing).status).toBe(0);
  expect(landed('canvas/project/Menu.dc.html')).toBe('<b>one</b>');
  const sources = JSON.parse(landed('prototypes/ui/sources.json')) as Record<string, { both?: object }>;
  expect(Object.keys(sources[CANVAS]?.both ?? {})).toEqual(['project/Menu.dc.html']);
});
