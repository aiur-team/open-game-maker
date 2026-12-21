import { expect, it, vi } from 'vitest';
vi.mock('@ogm/builder', () => ({ createIssuesClient: () => ({ ensureLabel: async () => {} }) }));
import { createReviewIssues } from '../../src/review-rounds/issues.js';

it('checks current hold labels and fails closed on invalid responses', async () => {
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ labels: [{ name: 'agent:paused' }] }))
    .mockResolvedValueOnce(Response.json({ labels: [{ name: 'hold:creator' }] }))
    .mockResolvedValueOnce(Response.json({ labels: [{ name: 'agent:in-progress' }] }))
    .mockResolvedValueOnce(Response.json({ labels: [{}] }))
    .mockResolvedValueOnce(Response.json({ labels: [{ name: 'phase:build' }] }));
  const issues = createReviewIssues('fixture-token', fetchImpl);
  expect(await issues.held('owner/repo', '42')).toBe(true);
  expect(await issues.held('owner/repo', '42')).toBe(true);
  expect(await issues.held('owner/repo', '42')).toBe(false);
  await expect(issues.held('owner/repo', '42')).rejects.toThrow('github_review_invalid_response');
  expect(await issues.labels!('owner/repo', '42')).toEqual(['phase:build']);
});

it('closes a killed review as not planned', async () => {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 }));
  await createReviewIssues('fixture-token', fetchImpl).cancel('owner/repo', '42');
  const [url, init] = fetchImpl.mock.calls[0]!;
  expect(String(url)).toContain('/repos/owner/repo/issues/42');
  expect(JSON.parse(String(init?.body))).toEqual({ state: 'closed', state_reason: 'not_planned' });
});

it('replaces only fidelity and effort labels, preserving other model labels', async () => {
  const labels = ['phase:mock', 'phase:prototype', 'model:low', 'model:high', 'model:remote', 'bug'];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (init?.method === 'GET') return new Response(JSON.stringify(labels.map((name) => ({ name }))));
    if (init?.method === 'DELETE') {
      const name = decodeURIComponent(url.split('/').at(-1)!);
      labels.splice(labels.indexOf(name), 1);
      return new Response(null, { status: 204 });
    }
    if (init?.method === 'POST') labels.push(...(JSON.parse(String(init.body)).labels as string[]));
    return new Response('{}');
  });
  const issues = createReviewIssues('fixture-token', fetchImpl);
  await issues.setFidelity('owner/repo', '42', 'build', 'xhigh');
  await issues.setFidelity('owner/repo', '42', 'build', 'xhigh');
  expect(labels.sort()).toEqual(['bug', 'model:remote', 'model:xhigh', 'phase:build']);
});

it('detects an already dispatched legacy successor without treating missing state as proof', async () => {
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ state: 'open', labels: [{ name: 'game:fixture' }, { name: 'agent:in-progress' }] }),
    )
    .mockResolvedValueOnce(Response.json({ state: 'open', labels: [{ name: 'game:fixture' }] }))
    .mockResolvedValueOnce(Response.json({ state: 'open', labels: [{}] }));
  const issues = createReviewIssues('fixture-token', fetchImpl);
  expect(await issues.legacyStarted('owner/repo', '77')).toBe(true);
  expect(await issues.legacyStarted('owner/repo', '77')).toBe(false);
  await expect(issues.legacyStarted('owner/repo', '77')).rejects.toThrow('github_review_invalid_response');
});

it("replaces every model label with a ticket's own model and refuses one aiur cannot read (#2158)", async () => {
  const labels = ['phase:build', 'model:xhigh', 'model:claude-opus-5-5', 'bug'];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (init?.method === 'GET') return new Response(JSON.stringify(labels.map((name) => ({ name }))));
    if (init?.method === 'DELETE') {
      labels.splice(labels.indexOf(decodeURIComponent(url.split('/').at(-1)!)), 1);
      return new Response(null, { status: 204 });
    }
    if (init?.method === 'POST') labels.push(...(JSON.parse(String(init.body)).labels as string[]));
    return new Response('{}');
  });
  const issues = createReviewIssues('fixture-token', fetchImpl);
  await issues.setModel('owner/repo', '42', ['model:codex-gpt-6.1-terra', 'model:medium']);
  expect(labels.sort()).toEqual(['bug', 'model:codex-gpt-6.1-terra', 'model:medium', 'phase:build']);
  await expect(issues.setModel('owner/repo', '42', ['model:bad label'])).rejects.toThrow('invalid_model_labels');
  await expect(issues.setModel('owner/repo', 'x', ['model:codex'])).rejects.toThrow('invalid_model_labels');
});
