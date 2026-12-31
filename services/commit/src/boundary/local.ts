import { execFileSync } from 'node:child_process';

import type { HostFileGrant } from '@ogm/asset-cards/host-grants';
import type { BoundaryVerdict } from '@ogm/contracts';

import type { GitHubRequest } from '../types.js';
import { normalizeGamePath } from '../paths.js';
import { createBlocklistLoader } from './blocklist.js';
import { withCoreEvidence, type CoreEvidence } from './vendored-pins.js';
import { evaluateBoundary } from './evaluate.js';
import { BoundaryInputError, buildTreeInput } from './inputs.js';
import { piiRule } from './rules/pii.js';
import { diagnosticHasSecret } from './rules/secret.js';
import type { BoundaryInput } from './types.js';
import { withVerifiedSources } from './verified-sources.js';

type GitSettings = { path?: string; home?: string; configGlobal?: string; configSystem?: string };

/** Limit Git to the named host settings and disable every network transport. */
export function localGitEnvironment(settings: GitSettings = {}): Record<string, string> {
  return {
    PATH: settings.path ?? '/usr/bin:/bin',
    ...(settings.home ? { HOME: settings.home } : {}),
    ...(settings.configGlobal ? { GIT_CONFIG_GLOBAL: settings.configGlobal } : {}),
    ...(settings.configSystem ? { GIT_CONFIG_SYSTEM: settings.configSystem } : {}),
    GIT_ALLOW_PROTOCOL: '',
    GIT_NO_LAZY_FETCH: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_TERMINAL_PROMPT: '0',
  };
}

/** Check source-derived diagnostics even when their original extension is not scanned for secrets. */
export function sensitiveLocalDiagnostic(text: string, profileNames: string[]): boolean {
  const content = text;
  const input: BoundaryInput = {
    mode: 'tree',
    actor: 'agent',
    visibility: 'private',
    draft: false,
    files: [
      {
        path: 'diagnostic.ts',
        status: 'added',
        bytes: Buffer.byteLength(content),
        sha256: '',
        binary: false,
        content,
      },
    ],
    lockfile: null,
    blocklist: new Set(),
    profileNames,
  };
  return diagnosticHasSecret(content) || piiRule(input).length > 0;
}

/** Evaluate the same committed tree and rules as a release, without GitHub. A standalone lock is checked against npm. */
export async function checkLocalBoundary(
  options: {
    checkout: string;
    ref: string;
    gamePath: string;
    visibility: 'public' | 'private';
    blocklistFile: string;
    profileNames: string[];
    gitSettings?: GitSettings;
    assetsRoot?: string | null;
    privateInstance?: boolean;
    fileGrants?: HostFileGrant[] | undefined;
  } & CoreEvidence,
): Promise<{ verdict: BoundaryVerdict; blocklistUnavailable: boolean; libraryUnavailable: boolean }> {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', options.checkout, ...args], {
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: localGitEnvironment(options.gitSettings),
    });
  const commit = git('rev-parse', '--verify', '--end-of-options', `${options.ref}^{commit}`).toString().trim();
  const gamePath = normalizeGamePath(options.gamePath);
  const entries = git('ls-tree', '-r', '-t', '-z', '--full-tree', commit, ...(gamePath ? ['--', `${gamePath}/`] : []))
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const match = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/u.exec(entry);
      if (!match) throw new Error('cannot read local git tree');
      return { mode: match[1], type: match[2], sha: match[3], path: match[4] };
    });
  const request: GitHubRequest = async <T>(route: string, parameters?: Record<string, unknown>) => {
    let data: unknown;
    if (route.endsWith('/git/commits/{commit_sha}')) data = { tree: { sha: commit } };
    else if (route.endsWith('/git/trees/{tree_sha}')) data = { truncated: false, tree: entries };
    else if (route.endsWith('/git/blobs/{file_sha}')) {
      const sha = parameters?.file_sha;
      if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/u.test(sha)) throw new Error('invalid local git blob');
      const raw = git('cat-file', 'blob', sha);
      data = { content: raw.toString('base64'), encoding: 'base64', size: raw.length };
    } else throw new Error('unexpected local git request');
    return { data: data as T };
  };
  const blocklist = await createBlocklistLoader(options.blocklistFile).load();
  try {
    const tree = await buildTreeInput({
      request,
      repository: { owner: 'local', name: 'checkout', visibility: options.visibility },
      sha: commit,
      gamePath,
      blocklist,
      profileNames: options.profileNames,
    });
    const evidence = await withCoreEvidence({ ...tree, fileGrants: options.fileGrants }, options);
    const verified = await withVerifiedSources(evidence, options.assetsRoot, { requireHost: true });
    const verdict = evaluateBoundary({
      ...verified,
      ...(options.privateInstance ? { privateInstance: true } : {}),
      reportAllFindings: true,
    });
    return {
      verdict,
      blocklistUnavailable: blocklist === null,
      libraryUnavailable: verified.inventoryUnavailable === true,
    };
  } catch (error) {
    // Malformed committed locks are deterministic release refusals, not transient host failures.
    if (!(error instanceof SyntaxError) && !(error instanceof BoundaryInputError)) throw error;
    return {
      verdict: { allowed: false, reasons: [{ code: 'denylist', detail: `gate error: ${error.name}` }] },
      blocklistUnavailable: blocklist === null,
      libraryUnavailable: false,
    };
  }
}

export { scopedLockfile } from './lockfile-scope.js';
export { holdsStreetAddress } from './rules/pii.js';
export { explicitSecret } from './rules/secret.js';
