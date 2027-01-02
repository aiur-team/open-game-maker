/** What the studio answers to `gm publish` in its tests, as JSON. */

/** Release checks: one build waits for its check. */
export const heldCandidate = (gitSha: string): string =>
  JSON.stringify({
    ...{ enabled: true, artifactReleaseGate: true, rejected: [], live: [] },
    candidates: [{ gameId: 'g_blobs', slug: 'blobs', buildId: 'build_held', gitSha, designRev: 8 }],
  });

/** Whether the pull request at the end of `url` answers review notes. */
export const reviewChange = (changedPrs: ReadonlySet<string>, url: string): string =>
  JSON.stringify({
    changedPerNotes: changedPrs.has(url.split('/').at(-1)!.split('?')[0]!),
    ...{ ticket: '42', roundId: 'fake-round' },
  });

export const failedBuild = (reasons: string[]): string =>
  JSON.stringify({ state: 'failed', buildId: null, ...(reasons.length ? { failureReasons: reasons } : {}) });
