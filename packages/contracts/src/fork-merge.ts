/** A staging worker has its own identity and lifecycle labels, never the game's main worker. */
export function forkMergeDaemonSlug(branchId: string): string {
  if (!/^b_[0-7][0-9A-HJKMNP-TV-Z]{25}$/u.test(branchId)) throw new Error('invalid fork staging branch');
  return `forkgate-${branchId.slice(2).toLowerCase()}`;
}

export function isForkMergeDaemonSlug(slug: string): boolean {
  return /^forkgate-[0-7][0-9a-hjkmnp-tv-z]{25}$/u.test(slug);
}
