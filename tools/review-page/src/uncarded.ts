export interface ReviewPullRequest {
  body: string;
  author?: { login: string };
  number?: number;
  state?: string;
  mergedAt?: string | null;
  updatedAt?: string;
}

/** Prefer the latest trusted PR for this ticket, including one already merged. */
export function latestReviewPullRequest(prs: ReviewPullRequest[], ticket: number, trustedAuthors: string[]) {
  const reference = new RegExp(`\\b(?:closes?|fixes?|resolves?|refs?|part of)\\s+#${ticket}(?!\\d)`, 'iu');
  return prs
    .filter(
      (pr) =>
        !!pr.author &&
        trustedAuthors.includes(pr.author.login) &&
        reference.test(pr.body) &&
        (!pr.state || ['OPEN', 'MERGED'].includes(pr.state.toUpperCase())),
    )
    .sort((a, b) => {
      const time = (pr: ReviewPullRequest) => Date.parse(pr.mergedAt || pr.updatedAt || '') || 0;
      return time(b) - time(a);
    })[0];
}

export function prototypeReviewTake(body: string): string {
  const section = /^##\s+Prototype review\s*\n([\s\S]*?)(?=^##\s|$(?![\s\S]))/imu.exec(body)?.[1];
  if (!section || /^\s*none\b/iu.test(section)) return 'Review the current build.';
  return (
    section
      .replace(/^\s*(?:\*\*)?(?:Play|Clip):.*$/gimu, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/gu, '')
      .replace(/\*\*/gu, '')
      .trim()
      .slice(0, 2000) || 'Review the current build.'
  );
}

/** A code-only PR may explicitly waive a prototype review, distinct from missing notes. */
export function waivesPrototypeReview(body: string): boolean {
  if (/^\s*Prototype review:\s*none\b.*$/imu.test(body)) return true;
  const section = /^##\s+Prototype review\s*\n([\s\S]*?)(?=^##\s|$(?![\s\S]))/imu.exec(body)?.[1];
  return !!section && /^\s*none\s*(?::[^\n]*)?\s*$/iu.test(section);
}
