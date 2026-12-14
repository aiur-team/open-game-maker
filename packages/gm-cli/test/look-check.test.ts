import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import sharp from 'sharp';

import { captureMetadataPath } from '../src/look/run-provenance.js';
import { gm, tempDir } from './helpers.js';

const REQUEST_MOCK = fileURLToPath(new URL('../../../skills/gm-image-mock/scripts/request-mock.py', import.meta.url));
const STILL = 'shots/desktop/t2.png';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

/** A game repo with one still and its target mock; `commitStills: false` is an instance repo that ignores `*.png`. */
function game({ stillBytes = 'frame-a', commitStills = true } = {}): string {
  const root = tempDir('gm-look-');
  git(root, 'init', '-q');
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  if (!commitStills) writeFileSync(join(root, '.gitignore'), '*.png\n');
  mkdirSync(join(root, 'shots/desktop'), { recursive: true });
  mkdirSync(join(root, 'design'), { recursive: true });
  writeFileSync(join(root, STILL), stillBytes);
  writeFileSync(join(root, 'design/target.png'), 'target');
  commit(root);
  return root;
}

function commit(root: string): void {
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'stills');
}

function capture(root: string, path: string, outputs: Record<string, string> = {}): void {
  const data = readFileSync(join(root, path));
  const blob = createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
  const file = captureMetadataPath(root, join(root, path));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ source: git(root, 'rev-parse', 'HEAD').trim(), blob, outputs }));
}

type Broker = { answer: string } | { error: string } | 'silent';

/**
 * Runs gm-image-mock's real look request and answers it the way the host broker does (once the request file
 * lands), so the test exercises the log format `request-mock.py` writes and `gm look check` reads.
 */
async function look(
  root: string,
  name: string,
  broker: Broker,
  refs: string[] = [STILL, 'design/target.png'],
): Promise<string> {
  let request = '';
  writeFileSync(join(root, 'questions.md'), 'Does the still match the target?');
  const args = ['--kind', 'look', '--name', name, '--out', 'looks', '--prompt-file', 'questions.md'];
  const wait = broker === 'silent' ? '1' : '30';
  const child = spawn(
    'python3',
    ['-I', REQUEST_MOCK, ...args, ...refs.flatMap((ref) => ['--ref', ref])].concat(['--wait', wait]),
    {
      cwd: root,
      stdio: 'ignore',
    },
  );
  const exited = new Promise((resolve) => child.on('close', resolve));
  if (broker !== 'silent') {
    const requests = join(root, '.gm-mock/requests');
    let posted: string | undefined;
    while (!posted) {
      posted = existsSync(requests)
        ? readdirSync(requests).find((file) => file.startsWith(`${name}-`) && file.endsWith('.json'))
        : undefined;
      if (!posted) await sleep(20);
    }
    // The host broker consumes each request it answers and names the answer after the request id.
    request = readFileSync(join(requests, posted), 'utf8');
    rmSync(join(requests, posted));
    const id = (JSON.parse(request) as { id: string }).id;
    const done = join(root, '.gm-mock/done', `${id}.json`);
    if ('answer' in broker) {
      mkdirSync(join(root, 'looks'), { recursive: true });
      writeFileSync(join(root, 'looks', `${id}.look.md`), broker.answer);
      writeFileSync(done, JSON.stringify({ ok: true, file: `${id}.look.md` }));
    } else writeFileSync(done, JSON.stringify({ ok: false, error: broker.error }));
  }
  await exited;
  return request;
}

describe('gm look check', { timeout: 60_000 }, () => {
  it('warns for a provisional screen without an approved target before expiry and fails at that rung', async () => {
    const root = game();
    await look(root, 'prototype', { answer: 'VERDICT: pass' });
    mkdirSync(join(root, 'review'), { recursive: true });
    writeFileSync(
      join(root, 'review/decisions.json'),
      JSON.stringify({
        screens: { play: { provisional: { owner: 'Kevin', until: 'build' } } },
      }),
    );

    const prototype = await gm(['look', 'check', '--phase', 'prototype', '--json'], { cwd: root });
    expect(prototype.code).toBe(0);
    expect(JSON.parse(prototype.out.join('\n')).stills).toContainEqual(
      expect.objectContaining({
        status: 'warning',
        detail: expect.stringContaining('approved look target still required'),
      }),
    );

    const build = await gm(['look', 'check', '--phase', 'build', '--json'], { cwd: root });
    expect(build.code).toBe(1);
    expect(JSON.parse(build.out.join('\n')).stills).toContainEqual(
      expect.objectContaining({ status: 'fail', detail: expect.stringContaining('expired at build') }),
    );
  });

  it('rejects malformed provisional scope metadata', async () => {
    const root = game();
    mkdirSync(join(root, 'review'), { recursive: true });
    writeFileSync(
      join(root, 'review/decisions.json'),
      JSON.stringify({
        screens: { play: { target: 'design/target.png', provisional: { owner: '', until: 'build' } } },
      }),
    );
    const result = await gm(['look', 'check', '--json'], { cwd: root });
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out.join('\n')).stills).toContainEqual(
      expect.objectContaining({ detail: expect.stringContaining('needs a non-empty owner and valid until rung') }),
    );
  });

  it('passes when the newest look at the committed still answers VERDICT: pass', async () => {
    const root = game();
    await look(root, 'first', { answer: 'Matches the target.\n\nVERDICT: pass\n' });

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.err).toEqual([]);
    expect(result.out).toEqual(['look ok: 1 committed stills pass']);
    expect(result.code).toBe(0);
  });

  it('fails a still whose look answered VERDICT: fail, so the worker cannot push past it (Blobs #117)', async () => {
    const root = game();
    await look(root, 'first', { answer: 'The HUD covers the player.\n\n**VERDICT: fail**\n' });

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.code).toBe(1);
    expect(result.err).toHaveLength(1);
    expect(result.err[0]).toMatch(
      new RegExp(
        `^fail ${STILL}: VERDICT: fail in looks/first-[0-9a-f]{8}\\.look\\.md; fix what it names, then look again\\nThe HUD covers the player\\.`,
      ),
    );
  });

  it('reports a broker error such as 402 as blocked, never as a pass', async () => {
    const root = game();
    await look(root, 'first', { answer: 'VERDICT: pass' });
    await look(root, 'second', { error: '402 Payment Required' });

    const result = await gm(['look', 'check', '--json'], { cwd: root });

    expect(result.code).toBe(1);
    expect(JSON.parse(result.out.join('\n'))).toEqual({
      ok: false,
      blocked: true,
      stills: [{ path: STILL, status: 'blocked', detail: 'look broker error: 402 Payment Required' }],
    });
  });

  it('reports a broker that never answers as blocked', async () => {
    const root = game();
    await look(root, 'first', 'silent');

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.code).toBe(1);
    expect(result.err[0]).toBe(`blocked ${STILL}: look broker error: no answer from the mock broker in 1s`);
  });

  // Evidence committed under review/<ticket>/ for a PR is an archive, not this run's render: an earlier ticket's still
  // there must neither replace nor fail the current one.
  it('ignores stills kept as review evidence under review/', async () => {
    const root = game();
    mkdirSync(join(root, 'review/208/stills'), { recursive: true });
    writeFileSync(join(root, 'review/208/stills/t2.png'), 'an older ticket');
    commit(root);
    await look(root, 'first', { answer: 'VERDICT: pass' });

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.err).toEqual([]);
    expect(result.out).toEqual(['look ok: 1 committed stills pass']);
  });

  it('ignores review/ stills in a repo that renders without committing', async () => {
    const root = game({ commitStills: false });
    mkdirSync(join(root, 'review/208'), { recursive: true });
    writeFileSync(join(root, 'review/208/t2.png'), 'an older ticket');
    await look(root, 'first', { answer: 'VERDICT: pass' });

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.err).toEqual([]);
    expect(result.out).toEqual(['look ok: 1 rendered stills pass']);
  });

  it('judges the bytes at HEAD: a pass on an older render does not cover a re-rendered still', async () => {
    const root = game({ stillBytes: 'frame-a' });
    await look(root, 'first', { answer: 'VERDICT: pass' });
    writeFileSync(join(root, STILL), 'frame-b');
    commit(root);

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.code).toBe(1);
    expect(result.err[0]).toMatch(new RegExp(`^missing ${STILL}: no look answer for this version of the still; `));
  });

  it('does not reuse the last answer when a request name is reused for new bytes', async () => {
    const root = game({ stillBytes: 'frame-a' });
    await look(root, 'first', { answer: 'VERDICT: pass' });
    writeFileSync(join(root, STILL), 'frame-b');
    commit(root);
    // The broker has not answered the new bytes yet: the old pass must not be taken as their answer.
    await look(root, 'first', 'silent');

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.code).toBe(1);
    expect(result.err[0]).toBe(`blocked ${STILL}: look broker error: no answer from the mock broker in 1s`);
  });

  it('does not trust an answer file that changed after its look (a later look reusing the name overwrote it)', async () => {
    const root = game();
    const request = JSON.parse(await look(root, 'first', { answer: 'VERDICT: fail' })) as { id: string };
    writeFileSync(join(root, 'looks', `${request.id}.look.md`), 'VERDICT: pass');

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.code).toBe(1);
    expect(result.err[0]).toMatch(
      new RegExp(`^missing ${STILL}: looks/${request.id}\\.look\\.md changed after the look; `),
    );
  });

  it('lets the newest look decide and fails an answer that does not end in a verdict', async () => {
    const root = game();
    await look(root, 'first', { answer: 'VERDICT: fail' });
    await look(root, 'second', {
      answer: 'VERDICT: pass\n\nCorrection: the image did not load, so I cannot judge it.',
    });

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.code).toBe(1);
    expect(result.err).toHaveLength(1);
    expect(result.err[0]).toMatch(
      new RegExp(`^fail ${STILL}: looks/second-[0-9a-f]{8}\\.look\\.md does not end in a VERDICT line\\nVERDICT: pass`),
    );
    expect(result.err[0]).toContain('Correction: the image did not load');
  });

  it('judges rendered stills in a repo that ignores *.png, and never passes with nothing to judge', async () => {
    const root = game({ commitStills: false });
    rmSync(join(root, STILL));
    const empty = await gm(['look', 'check'], { cwd: root });
    writeFileSync(join(root, STILL), 'frame-a');
    await look(root, 'first', { answer: 'VERDICT: pass' });
    const judged = await gm(['look', 'check'], { cwd: root });

    expect(empty.code).toBe(1);
    expect(empty.err).toEqual(['no tN.png stills to judge: run gm run, then look at its stills']);
    expect(judged.out).toEqual(['look ok: 1 rendered stills pass']);
    expect(judged.code).toBe(0);
  });

  it('asks the look model for the verdict line the gate reads', async () => {
    const root = game();
    const request = JSON.parse(await look(root, 'first', { answer: 'VERDICT: pass' })) as { prompt: string };

    expect(request.prompt).toMatch(/VERDICT: pass` or `VERDICT: fail`\.$/);
    expect(request.prompt).toContain('List the differences to fix, worst first.');
  });
});

describe('changed look checks', { timeout: 60_000 }, () => {
  it('replays a declared profile from verified scope images in a fresh checkout', async () => {
    const root = game({ commitStills: false });
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const base = git(root, 'rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'review'), { recursive: true });
    mkdirSync(join(root, 'look'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), '*.png\nlook/*.json\n');
    const image = await sharp(
      Buffer.from(
        '<svg width="140" height="140" xmlns="http://www.w3.org/2000/svg"><rect width="140" height="140" fill="#191919"/><circle cx="70" cy="70" r="48" fill="#1e1e1e"/><path d="M 45 29 A 48 48 0 0 1 95 29 M 45 111 A 48 48 0 0 0 95 111" fill="none" stroke="#5d5d5d" stroke-width="3"/></svg>',
      ),
    )
      .png()
      .toBuffer();
    writeFileSync(join(root, 'design/target.png'), image);
    writeFileSync(join(root, STILL), image);
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"play":{"target":"design/target.png"}}}');
    writeFileSync(
      join(root, 'design/look-profiles.json'),
      JSON.stringify([
        {
          screen: 'play',
          reference: 'design/target.png',
          render: STILL,
          shape: 'circle',
          refBox: [22, 22, 96, 96],
          candBox: [22, 22, 96, 96],
        },
      ]),
    );
    writeFileSync(join(root, 'look/play.sheet.png'), 'sheet');
    const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
    writeFileSync(
      join(root, 'look/play.sheet.png.json'),
      JSON.stringify({ sheet: hash('sheet'), target: hash(image), still: hash(image) }),
    );
    commit(root);
    capture(root, STILL);
    await look(root, 'sheet-profile', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    await look(root, 'still-profile', { answer: 'VERDICT: pass' }, [STILL]);
    expect((await gm(['look', 'scope', 'add', 'play', '--still', STILL], { cwd: root })).code).toBe(0);
    git(root, 'add', 'design/look-scope.json');
    git(root, 'commit', '-qm', 'record scope');
    const clone = tempDir('gm-look-profile-clone-');
    git(clone, 'clone', '-q', root, '.');
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: clone });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out[0]!).stills).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'design/look-profiles.json', status: 'pass' })]),
    );
    const prior = git(clone, 'rev-parse', 'HEAD').trim();
    const manifest = join(clone, 'design/look-profiles.json');
    writeFileSync(manifest, `${readFileSync(manifest, 'utf8')}\n`);
    git(clone, 'add', 'design/look-profiles.json');
    git(clone, 'commit', '-qm', 'change profile');
    const changed = await gm(['look', 'check', '--changed', prior, '--json'], { cwd: clone });
    expect(changed.code).toBe(1);
    expect(changed.out[0]).toContain('profile changes need refreshed evidence');
  });
  it('fails closed for visual paths without a scope and permits nonvisual changes', async () => {
    const root = game();
    const base = git(root, 'rev-parse', 'HEAD').trim();
    writeFileSync(join(root, 'gameplay.ts'), 'gameplay');
    commit(root);
    expect((await gm(['look', 'check', '--changed', base], { cwd: root })).code).toBe(0);
    mkdirSync(join(root, 'src/scenes'), { recursive: true });
    writeFileSync(join(root, 'src/scenes/play.ts'), 'screen');
    commit(root);
    const missing = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(missing.code).toBe(1);
    expect(
      JSON.parse(missing.out[0]!).stills.some((item: { path: string }) => item.path === 'design/look-scope.json'),
    ).toBe(true);
    expect(missing.out[0]).toContain('gm look scope add <screen> --still <png>');
  });

  it.each(['{}', 'null'])('reports malformed scope %s as a failure', async (value) => {
    const root = game();
    const base = git(root, 'rev-parse', 'HEAD').trim();
    writeFileSync(join(root, 'design/look-scope.json'), value);
    commit(root);
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(result.code).toBe(1);
    expect(
      JSON.parse(result.out[0]!).stills.some(
        (item: { detail: string }) => item.detail === 'invalid visual scope manifest',
      ),
    ).toBe(true);
  });

  it('replays scoped screen evidence in a fresh checkout', async () => {
    const root = game();
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const base = git(root, 'rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'review'), { recursive: true });
    mkdirSync(join(root, 'look'), { recursive: true });
    mkdirSync(join(root, 'design/flow/screens/target'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), '*.png\nlook/*.json\n');
    writeFileSync(join(root, 'design/flow/screens/target/play.png'), 'target');
    writeFileSync(
      join(root, 'review/decisions.json'),
      '{"screens":{"play":{"target":"design/flow/screens/target/play.png"}}}',
    );
    writeFileSync(join(root, 'look/play.sheet.png'), 'sheet');
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    writeFileSync(
      join(root, 'look/play.sheet.png.json'),
      JSON.stringify({ sheet: hash('sheet'), target: hash('target'), still: hash('frame-a') }),
    );
    commit(root);
    writeFileSync(join(root, STILL), 'new capture');
    writeFileSync(
      join(root, 'look/play.sheet.png.json'),
      JSON.stringify({ sheet: hash('sheet'), target: hash('target'), still: hash('new capture') }),
    );
    mkdirSync(join(root, 'shots/ignored'), { recursive: true });
    writeFileSync(join(root, 'shots/ignored/t2.png'), 'ignored still');
    const state = Buffer.from('{}');
    writeFileSync(join(root, 'shots/state.json'), state);
    const stateBlob = createHash('sha1').update(`blob ${state.length}\0`).update(state).digest('hex');
    const outputs = { 'shots/state.json': stateBlob };
    capture(root, STILL, outputs);
    capture(root, 'shots/ignored/t2.png', outputs);
    git(root, 'add', STILL, 'shots/state.json');
    git(root, 'commit', '-qm', 'capture still');
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    await look(root, 'still', { answer: 'VERDICT: pass' });
    await look(root, 'ignored', { answer: 'VERDICT: pass' }, ['shots/ignored/t2.png']);
    const provenance = captureMetadataPath(root, join(root, STILL));
    const recordedCapture = readFileSync(provenance, 'utf8');
    writeFileSync(provenance, JSON.stringify({ ...JSON.parse(recordedCapture), source: '0'.repeat(40) }));
    expect((await gm(['look', 'scope', 'add', 'play', '--still', STILL], { cwd: root })).code).toBe(2);
    writeFileSync(provenance, recordedCapture);
    expect((await gm(['look', 'scope', 'add', 'play'], { cwd: root })).code).toBe(2);
    expect(
      (await gm(['look', 'scope', 'add', 'play', '--still', STILL, '--still', 'shots/ignored/t2.png'], { cwd: root }))
        .code,
    ).toBe(0);
    git(root, 'add', 'design/look-scope.json');
    git(root, 'commit', '-qm', 'record scope');
    const clone = tempDir('gm-look-clone-');
    git(clone, 'clone', '-q', root, '.');
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: clone });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out[0]!).stills.some((item: { status: string }) => item.status === 'pass')).toBe(true);
    mkdirSync(join(clone, 'shots/ignored'), { recursive: true });
    writeFileSync(join(clone, 'shots/ignored/t2.png'), 'different still');
    expect((await gm(['look', 'check', '--changed', base], { cwd: clone })).code).toBe(1);
    rmSync(join(clone, 'shots/ignored'), { recursive: true });
    mkdirSync(join(clone, '.gm-mock'));
    writeFileSync(
      join(clone, '.gm-mock/looks.jsonl'),
      JSON.stringify({ time: 1, ok: true, refs: [{ path: 'other.png', blob: 'irrelevant' }] }) + '\n',
    );
    expect((await gm(['look', 'check', '--changed', base], { cwd: clone })).code).toBe(0);
    const replayedScope = JSON.parse(readFileSync(join(clone, 'design/look-scope.json'), 'utf8'));
    const proof = replayedScope.screens.play.proof;
    const lookLog = join(clone, '.gm-mock/looks.jsonl');
    writeFileSync(
      lookLog,
      JSON.stringify({ time: proof.time - 1, ok: false, refs: proof.refs, error: 'older error' }) + '\n',
    );
    expect((await gm(['look', 'check', '--changed', base], { cwd: clone })).code).toBe(0);
    writeFileSync(
      lookLog,
      JSON.stringify({ time: proof.time + 1, ok: false, refs: proof.refs, error: 'new error' }) + '\n',
    );
    expect((await gm(['look', 'check', '--changed', base], { cwd: clone })).code).toBe(1);
    rmSync(join(clone, '.gm-mock'), { recursive: true });
    const staleClone = tempDir('gm-look-stale-');
    git(staleClone, 'clone', '-q', root, '.');
    mkdirSync(join(staleClone, 'src/screens'), { recursive: true });
    writeFileSync(join(staleClone, 'src/screens/title.ts'), 'changed after recording');
    commit(staleClone);
    const stale = await gm(['look', 'check', '--changed', base, '--json'], { cwd: staleClone });
    expect(stale.code).toBe(1);
    expect(
      JSON.parse(stale.out[0]!).stills.some((item: { detail: string }) =>
        item.detail.includes('visual scope is stale'),
      ),
    ).toBe(true);
    git(clone, 'switch', '-qc', 'advanced-base', base);
    writeFileSync(join(clone, 'unrelated.txt'), 'base change');
    commit(clone);
    git(clone, 'switch', '-q', '-');
    git(clone, 'merge', '-q', '--no-edit', 'advanced-base');
    expect((await gm(['look', 'check', '--changed', 'advanced-base'], { cwd: clone })).code).toBe(0);
    const scopeFile = join(clone, 'design/look-scope.json');
    const scope = JSON.parse(readFileSync(scopeFile, 'utf8'));
    scope.screens.play.stills = [];
    writeFileSync(scopeFile, JSON.stringify(scope));
    git(clone, 'add', 'design/look-scope.json');
    git(clone, 'commit', '-qm', 'omit still');
    const omitted = await gm(['look', 'check', '--changed', base, '--json'], { cwd: clone });
    expect(omitted.code).toBe(1);
    scope.screens.play.stills = [null];
    writeFileSync(scopeFile, JSON.stringify(scope));
    git(clone, 'add', 'design/look-scope.json');
    git(clone, 'commit', '-qm', 'malformed still');
    const malformed = await gm(['look', 'check', '--changed', base, '--json'], { cwd: clone });
    expect(malformed.code).toBe(1);
    expect(
      JSON.parse(malformed.out[0]!).stills.some((item: { detail: string }) =>
        item.detail.includes('invalid still evidence'),
      ),
    ).toBe(true);
  });

  it('rejects a looked-at capture made before a visual source change', async () => {
    const root = game();
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    mkdirSync(join(root, 'review'));
    mkdirSync(join(root, 'look'));
    writeFileSync(join(root, '.gitignore'), 'look/*.png\nlook/*.json\n');
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"play":{"target":"design/target.png"}}}');
    commit(root);
    writeFileSync(join(root, 'look/play.sheet.png'), 'sheet');
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    writeFileSync(
      join(root, 'look/play.sheet.png.json'),
      JSON.stringify({ sheet: hash('sheet'), target: hash('target'), still: hash('frame-a') }),
    );
    capture(root, STILL);
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    await look(root, 'still', { answer: 'VERDICT: pass' });
    mkdirSync(join(root, 'src/scenes'), { recursive: true });
    writeFileSync(join(root, 'src/scenes/play.ts'), 'new visual source');
    git(root, 'add', 'src/scenes/play.ts');
    git(root, 'commit', '-qm', 'change screen');
    const result = await gm(['look', 'scope', 'add', 'play', '--still', STILL], { cwd: root });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('stale capture');
  });

  it('replays scoped evidence for a tracked symlink target', async () => {
    const root = game();
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const base = git(root, 'rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'review'));
    mkdirSync(join(root, 'look'));
    mkdirSync(join(root, 'design/flow/screens/target'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'look/*.png\nlook/*.json\n');
    writeFileSync(join(root, 'review/mock.png'), 'target');
    symlinkSync('mock.png', join(root, 'review/mock-link.png'));
    symlinkSync('../../../../review/mock-link.png', join(root, 'design/flow/screens/target/play.png'));
    writeFileSync(
      join(root, 'review/decisions.json'),
      '{"screens":{"play":{"target":"design/flow/screens/target/play.png"}}}',
    );
    commit(root);
    writeFileSync(join(root, 'look/play.sheet.png'), 'sheet');
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    writeFileSync(
      join(root, 'look/play.sheet.png.json'),
      JSON.stringify({ sheet: hash('sheet'), target: hash('target'), still: hash('frame-a') }),
    );
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    await look(root, 'still', { answer: 'VERDICT: pass' });
    capture(root, STILL);
    expect((await gm(['look', 'scope', 'add', 'play', '--still', STILL], { cwd: root })).code).toBe(0);
    git(root, 'add', 'design/look-scope.json');
    git(root, 'commit', '-qm', 'scope');
    const clone = tempDir('gm-look-link-');
    git(clone, 'clone', '-q', root, '.');
    expect((await gm(['look', 'check', '--changed', base], { cwd: clone })).code).toBe(0);
  });

  it('rejects scoped evidence if a previously tracked target is deleted', async () => {
    const root = game();
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const base = git(root, 'rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'review'));
    mkdirSync(join(root, 'look'));
    writeFileSync(join(root, '.gitignore'), 'look/*.png\nlook/*.json\n');
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"play":{"target":"design/target.png"}}}');
    commit(root);
    writeFileSync(join(root, 'look/play.sheet.png'), 'sheet');
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    writeFileSync(
      join(root, 'look/play.sheet.png.json'),
      JSON.stringify({ sheet: hash('sheet'), target: hash('target'), still: hash('frame-a') }),
    );
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    await look(root, 'still', { answer: 'VERDICT: pass' });
    capture(root, STILL);
    expect((await gm(['look', 'scope', 'add', 'play', '--still', STILL], { cwd: root })).code).toBe(0);
    git(root, 'add', 'design/look-scope.json');
    git(root, 'commit', '-qm', 'scope');
    rmSync(join(root, 'design/target.png'));
    git(root, 'add', '-u');
    git(root, 'commit', '-qm', 'delete target');
    const clone = tempDir('gm-look-deleted-');
    git(clone, 'clone', '-q', root, '.');
    expect((await gm(['look', 'check', '--changed', base], { cwd: clone })).code).toBe(1);
  });

  it('reports unattributed ignored renders without failing an empty change', async () => {
    const root = game({ commitStills: false });
    const base = git(root, 'rev-parse', 'HEAD').trim();
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out[0]!).inherited[0].path).toBe(STILL);
  });

  it('does not accept an old sheet when its approved target changes', async () => {
    const root = game();
    mkdirSync(join(root, 'review'), { recursive: true });
    mkdirSync(join(root, 'look'), { recursive: true });
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"play":{"target":"design/target.png"}}}');
    writeFileSync(join(root, 'look/play.sheet.png'), 'old sheet');
    commit(root);
    const base = git(root, 'rev-parse', 'HEAD').trim();
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    writeFileSync(join(root, 'design/target.png'), 'new target');
    commit(root);
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out[0]!).stills[0].detail).toContain('regenerate the sheet for the current target');
  });

  it('requires a fresh sheet when a screen decision changes its target path', async () => {
    const root = game();
    mkdirSync(join(root, 'review'), { recursive: true });
    mkdirSync(join(root, 'look'), { recursive: true });
    writeFileSync(join(root, 'design/new.png'), 'new target');
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"play":{"target":"design/target.png"}}}');
    writeFileSync(join(root, 'look/play.sheet.png'), 'old sheet');
    commit(root);
    const base = git(root, 'rev-parse', 'HEAD').trim();
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"play":{"target":"design/new.png"}}}');
    commit(root);
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out[0]!).stills[0].detail).toContain('regenerate the sheet for the current target');
  });

  it('fails when a changed approved target is deleted', async () => {
    const root = game();
    mkdirSync(join(root, 'review'), { recursive: true });
    mkdirSync(join(root, 'look'), { recursive: true });
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"play":{"target":"design/target.png"}}}');
    writeFileSync(join(root, 'look/play.sheet.png'), 'old sheet');
    commit(root);
    const base = git(root, 'rev-parse', 'HEAD').trim();
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    rmSync(join(root, 'design/target.png'));
    commit(root);
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out[0]!).stills[0].detail).toContain('approved target is missing');
  });

  it('ignores changes made only on the base branch', async () => {
    const root = game();
    git(root, 'branch', 'base');
    git(root, 'switch', '-q', 'base');
    writeFileSync(join(root, STILL), 'base-only');
    commit(root);
    git(root, 'switch', '-q', '-');
    writeFileSync(join(root, 'ticket.txt'), 'ticket');
    commit(root);
    const result = await gm(['look', 'check', '--changed', 'base', '--json'], { cwd: root });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out[0]!).stills).toEqual([]);
    expect(JSON.parse(result.out[0]!).inherited[0].path).toBe(STILL);
  });

  it('reports ignored renders from earlier work as inherited', async () => {
    const root = game({ commitStills: false });
    const base = git(root, 'rev-parse', 'HEAD').trim();
    writeFileSync(join(root, 'ticket.txt'), 'nonvisual change');
    commit(root);
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    const report = JSON.parse(result.out[0]!);
    expect(result.code).toBe(0);
    expect(report.stills).toEqual([]);
    expect(report.inherited.some((item: { path: string }) => item.path === STILL)).toBe(true);
  });

  it('requires scope for a verified capture made after a generic game source change', async () => {
    const root = game({ commitStills: false });
    const base = git(root, 'rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'src/audio'), { recursive: true });
    writeFileSync(join(root, 'src/audio/sound.ts'), 'playSound();');
    commit(root);
    capture(root, STILL);
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(result.code).toBe(1);
    expect(
      JSON.parse(result.out[0]!).stills.some((item: { path: string }) => item.path === 'design/look-scope.json'),
    ).toBe(true);
  });

  it('requires scope for changed game drawing code without a verified capture', async () => {
    const root = game({ commitStills: false });
    const base = git(root, 'rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src/drawing.ts'), 'drawCanvas();');
    commit(root);
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(result.code).toBe(1);
    expect(
      JSON.parse(result.out[0]!).stills.some((item: { path: string }) => item.path === 'design/look-scope.json'),
    ).toBe(true);
  });

  it('gates scoped ignored captures and reports other ignored captures as inherited', async () => {
    const root = game({ commitStills: false });
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const base = git(root, 'rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'review'), { recursive: true });
    mkdirSync(join(root, 'look'), { recursive: true });
    mkdirSync(join(root, 'shots/old'), { recursive: true });
    writeFileSync(join(root, 'src/index.ts'), 'drawCanvas();');
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"play":{"target":"design/target.png"}}}');
    writeFileSync(join(root, 'look/play.sheet.png'), 'sheet');
    writeFileSync(join(root, 'shots/old/t2.png'), 'old capture');
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    writeFileSync(
      join(root, 'look/play.sheet.png.json'),
      JSON.stringify({
        sheet: hash('sheet'),
        target: hash('target'),
        still: hash('frame-a'),
      }),
    );
    commit(root);
    capture(root, STILL);
    await look(root, 'current', { answer: 'VERDICT: pass' });
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    expect((await gm(['look', 'scope', 'add', 'play', '--still', STILL], { cwd: root })).code).toBe(0);
    git(root, 'add', 'design/look-scope.json');
    git(root, 'commit', '-qm', 'record scope');
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    const report = JSON.parse(result.out[0]!);
    expect(result.code).toBe(0);
    expect(
      report.stills.some((item: { path: string; status: string }) => item.path === STILL && item.status === 'pass'),
    ).toBe(true);
    expect(report.inherited.some((item: { path: string }) => item.path === 'shots/old/t2.png')).toBe(true);
  });

  it('ignores another game changing a same-named target', async () => {
    const root = game();
    mkdirSync(join(root, 'games/a/review'), { recursive: true });
    writeFileSync(join(root, 'games/a/gm.manifest.json'), '{}');
    writeFileSync(join(root, 'games/a/review/decisions.json'), '{"screens":{"play":{"target":"design/target.png"}}}');
    mkdirSync(join(root, 'games/b/design/flow/screens/target'), { recursive: true });
    commit(root);
    const base = git(root, 'rev-parse', 'HEAD').trim();
    writeFileSync(join(root, 'games/b/design/flow/screens/target/play.png'), 'other game');
    commit(root);
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: join(root, 'games/a') });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out[0]!).stills).toEqual([]);
    expect(
      JSON.parse(result.out[0]!).inherited.some(
        (item: { path: string }) => item.path === 'games/a/look/play.sheet.png',
      ),
    ).toBe(true);
  });

  it('selects only screens whose decision changed', async () => {
    const root = game();
    mkdirSync(join(root, 'review'), { recursive: true });
    const decisions = join(root, 'review/decisions.json');
    writeFileSync(
      decisions,
      JSON.stringify({ screens: { play: { target: 'design/target.png' }, title: { target: 'design/title.png' } } }),
    );
    commit(root);
    const base = git(root, 'rev-parse', 'HEAD').trim();
    writeFileSync(
      decisions,
      JSON.stringify({ screens: { play: { target: 'design/new.png' }, title: { target: 'design/title.png' } } }),
    );
    commit(root);
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    const report = JSON.parse(result.out[0]!);
    expect(result.code).toBe(1);
    expect(report.stills.map((item: { path: string }) => item.path)).toEqual(['look/play.sheet.png']);
    expect(report.inherited.some((item: { path: string }) => item.path === 'look/title.sheet.png')).toBe(true);
  });

  it('selects changed targets and explicitly named screens', async () => {
    const root = game();
    mkdirSync(join(root, 'review'), { recursive: true });
    mkdirSync(join(root, 'design/flow/screens/target'), { recursive: true });
    writeFileSync(join(root, 'design/flow/screens/target/play.png'), 'play');
    writeFileSync(join(root, 'design/flow/screens/target/title.png'), 'title');
    writeFileSync(
      join(root, 'review/decisions.json'),
      JSON.stringify({
        screens: {
          play: { target: 'design/flow/screens/target/play.png' },
          title: { target: 'design/flow/screens/target/title.png' },
        },
      }),
    );
    commit(root);
    const base = git(root, 'rev-parse', 'HEAD').trim();
    writeFileSync(join(root, 'design/flow/screens/target/play.png'), 'changed');
    commit(root);
    const result = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(result.code).toBe(1);
    const report = JSON.parse(result.out[0]!);
    expect(report.stills.map((r: { path: string }) => r.path)).toEqual([
      'look/play.sheet.png',
      'design/look-scope.json',
    ]);
    expect(report.inherited.some((r: { path: string }) => r.path === 'look/title.sheet.png')).toBe(true);
    const named = await gm(['look', 'check', '--changed', base, '--screen', 'title', '--json'], { cwd: root });
    expect(JSON.parse(named.out[0]!).stills.map((r: { path: string }) => r.path)).toContain('look/title.sheet.png');
  });

  it('gates changed stills and reports inherited missing answers separately', async () => {
    const root = game();
    mkdirSync(join(root, 'shots/other'), { recursive: true });
    mkdirSync(join(root, 'review'), { recursive: true });
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"play":{"target":"design/target.png"}}}');
    writeFileSync(join(root, 'shots/other/t2.png'), 'old');
    commit(root);
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const base = git(root, 'rev-parse', 'HEAD').trim();
    writeFileSync(join(root, STILL), 'new');
    commit(root);
    const missing = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(missing.code).toBe(1);
    expect(JSON.parse(missing.out[0]!).stills.map((r: { path: string }) => r.path)).toContain(STILL);
    mkdirSync(join(root, 'look'));
    writeFileSync(join(root, 'look/play.sheet.png'), 'sheet');
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    writeFileSync(
      join(root, 'look/play.sheet.png.json'),
      JSON.stringify({ sheet: hash('sheet'), target: hash('target'), still: hash('new') }),
    );
    await look(root, 'changed', { answer: 'VERDICT: pass' });
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    capture(root, STILL);
    expect((await gm(['look', 'scope', 'add', 'play', '--still', STILL], { cwd: root })).code).toBe(0);
    git(root, 'add', 'design/look-scope.json');
    git(root, 'commit', '-qm', 'scope');
    const passed = await gm(['look', 'check', '--changed', base, '--json'], { cwd: root });
    expect(passed.code).toBe(0);
    expect(
      JSON.parse(passed.out[0]!).inherited.some((item: { path: string }) => item.path === 'shots/other/t2.png'),
    ).toBe(true);
    expect((await gm(['look', 'check', '--all'], { cwd: root })).code).toBe(1);
  });
});

describe('gm look check with approved targets', { timeout: 60_000 }, () => {
  const SHEET = 'look/select.sheet.png';

  it('does not require refreshed scope for pending-only profile changes', async () => {
    const root = game();
    mkdirSync(join(root, 'review'));
    writeFileSync(join(root, 'review/decisions.json'), JSON.stringify({ screens: { select: { target: null } } }));
    writeFileSync(
      join(root, 'design/look-scope.json'),
      JSON.stringify({ source: git(root, 'rev-parse', 'HEAD').trim(), inputs: {}, screens: {} }),
    );
    commit(root);
    const base = git(root, 'rev-parse', 'HEAD').trim();
    writeFileSync(
      join(root, 'design/look-profiles.json'),
      JSON.stringify([
        {
          screen: 'select',
          shape: 'circle',
          reference: 'old.png',
          render: STILL,
          refBox: [0, 0, 10, 10],
          candBox: [0, 0, 10, 10],
        },
      ]),
    );
    commit(root);
    const result = await gm(['look', 'check', '--changed', base], { cwd: root });
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).not.toContain('profile changes need refreshed evidence');
  });

  it('still requires non-pending scope for a shared visual change', async () => {
    const root = game();
    const base = git(root, 'rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'review'));
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'review/decisions.json'), JSON.stringify({ screens: { select: { target: null } } }));
    writeFileSync(join(root, 'src/game.ts'), 'export const game = 1;');
    const blob = git(root, 'hash-object', 'src/game.ts').trim();
    writeFileSync(
      join(root, 'design/look-scope.json'),
      JSON.stringify({ source: base, inputs: { 'src/game.ts': blob }, screens: { select: {} } }),
    );
    commit(root);
    const result = await gm(['look', 'check', '--changed', base], { cwd: root });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('visual changes need a ticket scope');
  });

  it('does not require a visual scope for changes to a pending screen', async () => {
    const root = game();
    const base = git(root, 'rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'review'));
    mkdirSync(join(root, 'src/screens'), { recursive: true });
    writeFileSync(join(root, 'review/decisions.json'), JSON.stringify({ screens: { select: { target: null } } }));
    writeFileSync(join(root, 'src/screens/select.ts'), 'export const select = 1;');
    commit(root);
    const result = await gm(['look', 'check', '--changed', base], { cwd: root });
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).toContain('pending look target for "select"');
  });

  it('skips old scope evidence for a pending screen in changed checks', async () => {
    const root = game();
    const base = git(root, 'rev-parse', 'HEAD').trim();
    mkdirSync(join(root, 'review'));
    writeFileSync(join(root, 'review/decisions.json'), JSON.stringify({ screens: { select: { target: null } } }));
    writeFileSync(
      join(root, 'design/look-scope.json'),
      JSON.stringify({ source: base, inputs: {}, screens: { select: {} } }),
    );
    commit(root);
    const result = await gm(['look', 'check', '--changed', base], { cwd: root });
    expect(result.err.join('\n')).not.toContain('invalid scope evidence for "select"');
    expect(result.err.join('\n')).toContain('pending look target for "select"');
  });

  it('lists null targets as pending without requiring a sheet', async () => {
    const root = game();
    mkdirSync(join(root, 'review'));
    writeFileSync(
      join(root, 'review/decisions.json'),
      JSON.stringify({ screens: { select: { target: null, provisional: { owner: 'team', until: 'mock' } } } }),
    );
    await look(root, 'still', { answer: 'VERDICT: pass' });
    const result = await gm(['look', 'check'], { cwd: root });
    expect(result.code).toBe(0);
    expect([...result.out, ...result.err].join('\n')).toContain('pending look target for "select"');
  });

  it('defers control profiles for a pending screen', async () => {
    const root = game();
    mkdirSync(join(root, 'review'));
    writeFileSync(join(root, 'review/decisions.json'), JSON.stringify({ screens: { select: { target: null } } }));
    writeFileSync(
      join(root, 'design/look-profiles.json'),
      JSON.stringify([
        {
          screen: 'select',
          shape: 'circle',
          reference: 'old.png',
          render: STILL,
          refBox: [0, 0, 10, 10],
          candBox: [0, 0, 10, 10],
        },
      ]),
    );
    await look(root, 'still', { answer: 'VERDICT: pass' });
    const result = await gm(['look', 'check', '--all'], { cwd: root });
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).toContain('control profile pending an approved target');
  });

  it('does not count a pending target as look evidence', async () => {
    const root = game();
    rmSync(join(root, STILL));
    commit(root);
    mkdirSync(join(root, 'review'));
    writeFileSync(join(root, 'review/decisions.json'), JSON.stringify({ screens: { select: { target: null } } }));
    const result = await gm(['look', 'check'], { cwd: root });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('no tN.png stills to judge');
  });

  it('rejects retired registry targets and explicit sheet overrides', async () => {
    const root = game();
    mkdirSync(join(root, 'review'));
    const decisions = join(root, 'review/decisions.json');
    writeFileSync(
      decisions,
      JSON.stringify({ screens: { select: { target: 'old.png' } }, retired_targets: ['old.png'] }),
    );
    await look(root, 'still', { answer: 'VERDICT: pass' });
    const check = await gm(['look', 'check'], { cwd: root });
    expect(check.code).toBe(1);
    expect(check.err.join('\n')).toContain('retired target');
    const sheet = await gm(['look', 'sheet', 'select', '--still', STILL, '--target', './old.png'], { cwd: root });
    expect(sheet.code).toBe(2);
    expect(sheet.err.join('\n')).toContain('retired');
  });

  it('rejects a symlink alias of a retired target', async () => {
    const root = game();
    mkdirSync(join(root, 'review'));
    writeFileSync(join(root, 'old.png'), 'retired');
    symlinkSync('old.png', join(root, 'alias.png'));
    writeFileSync(
      join(root, 'review/decisions.json'),
      JSON.stringify({ screens: { select: { target: 'alias.png' } }, retired_targets: ['old.png'] }),
    );
    await look(root, 'still', { answer: 'VERDICT: pass' });
    expect((await gm(['look', 'check'], { cwd: root })).err.join('\n')).toContain('retired target');
    expect(
      (await gm(['look', 'sheet', 'select', '--still', STILL, '--target', 'alias.png'], { cwd: root })).err.join('\n'),
    ).toContain('retired');
  });

  it('requires each target file to be recorded before accepting its judged sheet', async () => {
    const root = game();
    const target = 'design/flow/screens/target/play.png';
    mkdirSync(join(root, 'design/flow/screens/target'), { recursive: true });
    writeFileSync(join(root, target), 'approved');
    await look(root, 'still', { answer: 'VERDICT: pass' });
    const missing = await gm(['look', 'check'], { cwd: root });
    expect(missing.code).toBe(1);
    expect(missing.err.join('\n')).toContain('approved target "play" is not recorded');

    mkdirSync(join(root, 'review'));
    writeFileSync(join(root, 'review/decisions.json'), JSON.stringify({ screens: { play: { target } } }));
    mkdirSync(join(root, 'look'));
    writeFileSync(join(root, 'look/play.sheet.png'), 'sheet');
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, ['look/play.sheet.png']);
    expect((await gm(['look', 'check'], { cwd: root })).code).toBe(0);
  });

  it('reports every target whose actual path is absent from the decisions', async () => {
    const root = game();
    mkdirSync(join(root, 'design/flow/screens/target'), { recursive: true });
    writeFileSync(join(root, 'design/flow/screens/target/play.png'), 'play');
    writeFileSync(join(root, 'design/flow/screens/target/title.png'), 'title');
    mkdirSync(join(root, 'review'));
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"play":{"target":"design/target.png"}}}');
    await look(root, 'still', { answer: 'VERDICT: pass' });

    const result = await gm(['look', 'check'], { cwd: root });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('approved target "play" is not recorded');
    expect(result.err.join('\n')).toContain('approved target "title" is not recorded');
  });

  it('does not silently skip a symlinked target', async () => {
    const root = game();
    mkdirSync(join(root, 'design/flow/screens/target'), { recursive: true });
    symlinkSync('../../../target.png', join(root, 'design/flow/screens/target/play.png'));
    await look(root, 'still', { answer: 'VERDICT: pass' });
    const result = await gm(['look', 'check'], { cwd: root });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('approved target "play" is not recorded');
  });

  // Kevin judged Blobs against its renders on an iPad (#642): a screen with an approved target is only checked when
  // its still sits beside that target, so a look can say "this looks nothing like the render".
  function approved(): string {
    const root = game();
    mkdirSync(join(root, 'review'), { recursive: true });
    writeFileSync(join(root, 'review/decisions.json'), '{"screens":{"select":{"target":"design/target.png"}}}');
    return root;
  }

  it('fails while a screen with an approved target has no sheet, naming the command that makes one', async () => {
    const root = approved();
    await look(root, 'still', { answer: 'VERDICT: pass' });

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      `missing ${SHEET}: no sheet of "select" beside its target: gm look sheet select --still <png>`,
    ]);
  });

  it('fails when the look at the sheet reads a mismatch with the target, and passes when it reads a match', async () => {
    const root = approved();
    await look(root, 'still', { answer: 'VERDICT: pass' });
    mkdirSync(join(root, 'look'));
    writeFileSync(join(root, SHEET), 'still-beside-target');
    await look(root, 'sheet', { answer: 'The board is missing; the render shows it.\n\nVERDICT: fail' }, [SHEET]);
    const mismatch = await gm(['look', 'check'], { cwd: root });
    await look(root, 'sheet-2', { answer: 'Matches the render.\n\nVERDICT: pass' }, [SHEET]);
    const match = await gm(['look', 'check'], { cwd: root });

    expect(mismatch.code).toBe(1);
    expect(mismatch.err[0]).toMatch(new RegExp(`^fail ${SHEET}: VERDICT: fail in looks/sheet-`));
    expect(mismatch.err[0]).toContain('The board is missing; the render shows it.');
    expect(match.code).toBe(0);
    expect(match.err).toContain('unchecked: no control profiles declared in design/look-profiles.json');
  });

  it('a new sheet needs a new look: an answer for the old bytes does not cover it', async () => {
    const root = approved();
    await look(root, 'still', { answer: 'VERDICT: pass' });
    mkdirSync(join(root, 'look'));
    writeFileSync(join(root, SHEET), 'old-sheet');
    await look(root, 'sheet', { answer: 'VERDICT: pass' }, [SHEET]);
    writeFileSync(join(root, SHEET), 'new-sheet');

    const result = await gm(['look', 'check'], { cwd: root });

    expect(result.code).toBe(1);
    expect(result.err[0]).toMatch(new RegExp(`^missing ${SHEET}: no look answer for this version`));
  });

  it('gm look sheet takes the target from review/decisions.json and refuses a screen it does not name', async () => {
    const root = approved();
    const unknown = await gm(['look', 'sheet', 'play', '--still', STILL], { cwd: root });
    expect(unknown.code).toBe(2);
    expect(unknown.err[0]).toMatch(/no approved target for "play"/);
  });
});
