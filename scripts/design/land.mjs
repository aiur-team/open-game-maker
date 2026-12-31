/**
 * Puts files on the one open pull request for published designs, without touching the checkout the session works in
 * (#3945): blobs, tree and commit are written straight to git, then pushed to the branch below.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

export const BRANCH = process.env.OGM_DESIGN_BRANCH ?? 'design/published';
const MAX = 1024 * 1024 * 1024;

export function git(root, args, options = {}) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: MAX,
    timeout: 90_000,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options,
  });
}

/** The commit new designs build on: the open branch when it holds work main lacks, otherwise main. */
export function startPoint(root) {
  git(root, ['fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main']);
  const main = git(root, ['rev-parse', 'origin/main']).trim();
  try {
    git(root, ['fetch', '-q', 'origin', `+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}`]);
  } catch {
    return main; /* no such branch */
  }
  const tip = git(root, ['rev-parse', `origin/${BRANCH}`]).trim();
  try {
    git(root, ['merge-base', '--is-ancestor', tip, main]);
    return main;
  } catch {
    return tip;
  }
}

/** A file as it is on a commit, or null. */
export function fileAt(root, commit, path) {
  try {
    return git(root, ['cat-file', 'blob', `${commit}:${path}`], { encoding: 'buffer' });
  } catch {
    return null;
  }
}

/** Commits `files` (path to bytes, null deletes) on `parent`. Returns the commit, or null when nothing changes. */
export function commitFiles(root, parent, files, message) {
  const temp = mkdtempSync(join(tmpdir(), 'ogm-design-'));
  const env = { ...process.env, GIT_INDEX_FILE: join(temp, 'index') };
  try {
    git(root, ['read-tree', parent], { env });
    for (const [path, bytes] of files) {
      if (bytes === null) {
        git(root, ['update-index', '--force-remove', '--', path], { env });
        continue;
      }
      const blob = git(root, ['hash-object', '-w', '--stdin'], { input: bytes }).trim();
      git(root, ['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { env });
    }
    const tree = git(root, ['write-tree'], { env }).trim();
    if (tree === git(root, ['rev-parse', `${parent}^{tree}`]).trim()) return null;
    return git(root, ['commit-tree', tree, '-p', parent], { input: message }).trim();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const gh = (root, args) => execFileSync('gh', args, { cwd: root, encoding: 'utf8', timeout: 60_000, stdio: 'pipe' });

const BODY = `Refs #3945

Designs published as Claude artifacts, copied here by \`scripts/design/publish-hook.mjs\`. Later ones join this pull request while it is open. Each commit names its artifact and version. Pictures that aren't ours are grey boxes.

Roles: used design; added none; dropped none

## Related work
Reused: \`scripts/design/ui-home.mjs\`
Overlap: none
Verdict: build

## Review
Copied by a script. The unit tests check that each design is complete and holds no picture that isn't ours.
`;

/** Opens the pull request, or finds the open one. */
export function openPullRequest(root, title) {
  const found = gh(root, [
    'pr',
    'list',
    '--head',
    BRANCH,
    '--state',
    'open',
    '--json',
    'url',
    '--jq',
    '.[0].url // ""',
  ]);
  if (found.trim()) return found.trim();
  const temp = mkdtempSync(join(tmpdir(), 'ogm-design-'));
  try {
    writeFileSync(join(temp, 'body.md'), BODY);
    const args = ['pr', 'create', '--base', 'main', '--head', BRANCH, '--title', title];
    return gh(root, [...args, '--body-file', join(temp, 'body.md')]).trim();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Commits, pushes and opens the pull request. `build(commit)` returns the files for the commit it starts from. */
export function land(root, { build, message, title }) {
  for (let attempt = 1; ; attempt += 1) {
    const parent = startPoint(root);
    const commit = commitFiles(root, parent, build(parent), message);
    if (commit === null) return { commit: parent, url: null };
    try {
      git(root, ['push', '-q', 'origin', `${commit}:refs/heads/${BRANCH}`]);
      return { commit, url: openPullRequest(root, title) };
    } catch (error) {
      const raced = /non-fast-forward|fetch first|cannot lock ref/.test(String(error.stderr));
      if (!raced || attempt === 3) throw error;
    }
  }
}
