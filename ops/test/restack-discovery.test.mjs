import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { Github } from '../executor/core-batch-github.ts';
import { restackApi } from '../executor/restack-discovery.ts';

test('discovers previous bases and looks up merged parents by encoded branch', () => {
  const temp = mkdtempSync(join(tmpdir(), 'ogm-restack-api-'));
  const originalPath = process.env.PATH;
  const calls = [];
  try {
    writeFileSync(
      join(temp, 'gh'),
      `#!/usr/bin/env node
const query = process.argv.find((arg) => arg.startsWith('query='));
if (!query?.includes('BASE_REF_CHANGED_EVENT') || !query.includes('AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT') || !query.includes('p42:pullRequest(number:42)')) process.exit(1);
console.log(JSON.stringify({data:{repository:{
  p42:{timelineItems:{nodes:[{__typename:'AutomaticBaseChangeSucceededEvent',id:'auto',oldBase:'work/parent',newBase:'main',createdAt:'2026-12-15T00:00:00Z'}]}},
  p43:{timelineItems:{nodes:[{__typename:'BaseRefChangedEvent',id:'manual',previousRefName:'topic',currentRefName:'main',createdAt:'2026-12-15T00:01:00Z'}]}}
}}}));
`,
      { mode: 0o755 },
    );
    process.env.PATH = `${temp}:${originalPath}`;
    const api = restackApi({
      repo: 'fixture/core',
      api: (...args) => {
        calls.push(args);
        return [];
      },
      pull: (number) => ({ number }),
      candidate: (pull, includePC, checkRequired) => {
        assert.equal(includePC, true);
        assert.equal(checkRequired, false);
        if (pull.number === 44) throw new Error('unavailable');
        return pull.number === 42 ? { owningTicket: 77 } : undefined;
      },
    });
    const origins = api.origins([42, 43]);
    assert.deepEqual(origins.get(42), {
      id: 'auto',
      previousRefName: 'work/parent',
      currentRefName: 'main',
      createdAt: '2026-12-15T00:00:00Z',
    });
    assert.equal(origins.get(43).previousRefName, 'topic');
    assert.deepEqual(api.merged('work/parent'), []);
    assert.match(calls[0][0], /head=fixture%3Awork%2Fparent/);
    api.note({ number: 42 }, 'conflict');
    api.note({ number: 43 }, 'unresolved');
    api.note({ number: 44 }, 'unavailable');
    assert.deepEqual(calls.slice(1), [
      ['issues/77/comments', 'POST', { body: 'conflict' }],
      ['issues/43/comments', 'POST', { body: 'unresolved' }],
      ['issues/44/comments', 'POST', { body: 'unavailable' }],
    ]);
  } finally {
    process.env.PATH = originalPath;
    rmSync(temp, { recursive: true, force: true });
  }
});

test('a stacked descendant notifies its verified owning issue and falls back if it is a PR', () => {
  const github = new Github('fixture/core');
  const calls = [];
  let linkedIsPull = false;
  github.api = (path, method, body) => {
    calls.push([path, method, body]);
    if (path === 'issues/71') return { labels: [] };
    if (path === 'issues/72') return { labels: [], ...(linkedIsPull ? { pull_request: {} } : {}) };
    if (method === 'POST') return {};
    throw new Error(`unexpected API call: ${path}`);
  };
  const pull = {
    number: 200,
    state: 'open',
    draft: false,
    labels: [],
    body: 'Refs #71\n',
    created_at: '2026-12-15T00:00:00Z',
    head: { ref: 'aiur/72-descendant', sha: 'a'.repeat(40), repo: { full_name: 'fixture/core' } },
    base: { ref: 'stack/parent', sha: 'b'.repeat(40), repo: { full_name: 'fixture/core' } },
  };
  const api = restackApi(github);
  api.note(pull, 'conflict');
  assert.deepEqual(calls, [
    ['issues/71', undefined, undefined],
    ['issues/72', undefined, undefined],
    ['issues/72/comments', 'POST', { body: 'conflict' }],
  ]);
  assert.equal(pull.base.ref, 'stack/parent');
  calls.length = 0;
  linkedIsPull = true;
  pull.body = 'Refs #72\n';
  api.note(pull, 'conflict');
  assert.deepEqual(calls, [
    ['issues/72', undefined, undefined],
    ['issues/200/comments', 'POST', { body: 'conflict' }],
  ]);
});
