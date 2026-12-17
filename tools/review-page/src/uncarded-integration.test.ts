import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('keeps a fallback ticket uncarded until its page publication is recorded', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-publish-audit-'));
  const state = join(root, 'state');
  const output = join(root, 'out');
  const attention = join(root, 'attention');
  try {
    mkdirSync(state);
    const aiur = join(root, 'aiur');
    writeFileSync(aiur, `#!${process.execPath}\nconsole.log('Commands captured');\n`);
    chmodSync(aiur, 0o755);
    const gh = join(root, 'gh');
    const issue = { number: 2880, title: 'Review', body: '', labels: [], updatedAt: '2026-12-17' };
    const pr = {
      number: 1,
      state: 'OPEN',
      author: { login: 'worker' },
      body: 'Refs #2880\n![still](https://example.invalid/still.png)',
    };
    writeFileSync(
      gh,
      `#!${process.execPath}\nconst a=process.argv.slice(2);\n` +
        `console.log(JSON.stringify(a[0]==='pr' ? (a[1]==='view' ? {state:'OPEN'} : [${JSON.stringify(pr)}]) : a[1]==='list' ? [${JSON.stringify(issue)}] : a.includes('comments') ? {comments:[]} : {labels:[]}));\n`,
    );
    chmodSync(gh, 0o755);
    const inventory = join(root, 'inventory.json');
    writeFileSync(inventory, '[]');
    const playLinks = join(root, 'play-links.json');
    writeFileSync(
      playLinks,
      JSON.stringify({ 'ticket-core-2880': 'https://example.invalid/g/demo/play?scenario=old' }),
    );
    const config = join(root, 'config.json');
    writeFileSync(
      config,
      JSON.stringify({
        sources: [
          {
            key: 'core',
            checkout: root,
            repository: 'example/repo',
            aiur,
            gh,
            decideRepo: 'core',
            trustedAuthors: ['worker'],
          },
        ],
        mediaRoots: [root],
        output,
        state,
        artifactUrl: 'https://example.invalid/artifact',
        initialPublished: inventory,
        playLinks,
        attention,
      }),
    );
    const cli = resolve('src/cli.ts');
    const run = (...args: string[]) => execFileSync(process.execPath, [cli, ...args], { stdio: 'pipe' });
    const count = () => JSON.parse(readFileSync(join(state, 'uncarded-reviews.json'), 'utf8')).count;
    run('build', config);
    expect(count()).toBe(1);
    expect(readFileSync(attention, 'utf8')).toContain('UNCARDED-REVIEW core#2880');
    run('record', config, 'fixture-version');
    expect(count()).toBe(0);
    run('build', config);
    expect(count()).toBe(0);
    expect(readFileSync(attention, 'utf8').trim().split('\n')).toHaveLength(1);
    run('record', config, 'second-fixture-version');
    writeFileSync(
      playLinks,
      JSON.stringify({ 'ticket-core-2880': 'https://example.invalid/g/demo/play?scenario=new' }),
    );
    run('build', config);
    expect(count()).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
