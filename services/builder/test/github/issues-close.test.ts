import { describe, expect, it, vi } from 'vitest';

import { createIssuesClient, type GitHubRequest } from '../../src/github/issues.js';

// #3760: with no reason GitHub records a close as completed, so a cancelled step read as done.
describe('closing a ticket', () => {
  it('closes it as not planned', async () => {
    const request = vi.fn<GitHubRequest>().mockResolvedValue({ status: 200, data: {}, headers: {} });

    await createIssuesClient({ token: 'fixture', request }).close!('owner/game', 7);

    expect(request).toHaveBeenCalledExactlyOnceWith('PATCH /repos/{owner}/{repo}/issues/{issue_number}', {
      owner: 'owner',
      repo: 'game',
      issue_number: 7,
      state: 'closed',
      state_reason: 'not_planned',
    });
  });
});
