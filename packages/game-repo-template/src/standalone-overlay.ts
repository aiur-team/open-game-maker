import { createHash } from 'node:crypto';

import type { StandaloneFile, StandaloneUpstreamPin } from './repo.js';

const OGM_DIR = 'ogm';
const WORKFLOW = '.github/workflows/ci.yml';

function safePath(path: string): boolean {
  const parts = path.split('/');
  return (
    !path.includes('\0') &&
    !/[\\:]/u.test(path) &&
    parts.every((part) => part && !['.', '..', '.git', '.gm', 'node_modules'].includes(part))
  );
}

export function validateOverlayUpstream(upstream: StandaloneUpstreamPin): StandaloneUpstreamPin {
  if (
    !upstream ||
    !upstream.repository.trim() ||
    !upstream.license.trim() ||
    !/^[a-f0-9]{40}$/u.test(upstream.revision)
  )
    throw new Error('overlay upstream requires a repository, full commit SHA and licence');
  const directory = upstream.path;
  if (!safePath(directory) || ['ogm', '.github', '.aiur'].includes(directory.split('/')[0]!.toLowerCase()))
    throw new Error(`${directory}: invalid upstream directory for an overlay`);
  const files = Object.entries(upstream.files).sort(([a], [b]) => a.localeCompare(b));
  if (files.length === 0) throw new Error(`${directory}: overlay requires pinned upstream files`);
  for (const [path, sha256] of files) {
    if (!safePath(path) || !path.startsWith(`${directory}/`) || !/^[a-f0-9]{64}$/u.test(sha256))
      throw new Error(`${path}: invalid upstream file pin`);
  }
  return {
    repository: upstream.repository,
    revision: upstream.revision,
    path: directory,
    license: upstream.license,
    files: Object.fromEntries(files),
  };
}

function overlayContent(path: string, content: string | Uint8Array): string | Uint8Array {
  if (typeof content !== 'string') return content;
  if (path === WORKFLOW) {
    return content
      .replace('permissions:', 'defaults:\n  run:\n    working-directory: ogm\n\npermissions:')
      .replace('pnpm install --frozen-lockfile', 'pnpm install --frozen-lockfile --ignore-workspace');
  }
  if (['src/adapter.ts', 'src/main.ts', 'tests/conformance.test.ts'].includes(path))
    return content.replaceAll('../generated/upstream/engine.js', '../upstream/engine.js');
  if (path === 'tsconfig.json') return content.replace(', "generated"', '');
  if (path === 'AGENTS.md') {
    return content
      .replace(
        'This repository is one game; its root is the game root.',
        'This fork registers at its repository root. OGM files and package commands live in `ogm/`.',
      )
      .replace('pnpm install --frozen-lockfile', 'pnpm install --frozen-lockfile --ignore-workspace')
      .replace(
        '`upstream/` is pinned by `source.json`',
        'The existing game directory is pinned by `source.json` using repository-relative paths',
      )
      .replace('`assets.lock.json` holds', '`assets.lock.json` uses paths relative to the repository root and holds');
  }
  if (path === 'RIGHTS.md') {
    return content.replace(
      'The fixture engine in `upstream/` is original work released under CC0-1.0. `source.json` records its revision and hashes.',
      'The original game remains under its upstream licence. `source.json` records its revision, licence and hashes. The OGM starter engine in `ogm/upstream/` is original work released under CC0-1.0.',
    );
  }
  return content;
}

/** Keep the fork's own root files intact. The only root-level addition is its OGM CI workflow. */
export function overlayFiles(files: StandaloneFile[]): StandaloneFile[] {
  const mapped = files.map((file) => {
    if (!safePath(file.path)) throw new Error(`${file.path}: invalid overlay scaffold path`);
    return {
      ...file,
      path: file.path === WORKFLOW ? '.github/workflows/ogm.yml' : `${OGM_DIR}/${file.path}`,
      content: overlayContent(file.path, file.content),
    };
  });
  mapped.push({ path: `${OGM_DIR}/.npmrc`, content: 'ignore-workspace=true\n' });
  if (new Set(mapped.map((file) => file.path)).size !== mapped.length)
    throw new Error('duplicate overlay scaffold path');
  return mapped;
}

/** Existing upstream assets must match source.json. Only OGM-owned files can be emitted by the template. */
export function overlayVendoredFiles(files: StandaloneFile[], upstream: StandaloneUpstreamPin): StandaloneFile[] {
  return files.filter((file) => {
    if (!safePath(file.path)) throw new Error(`${file.path}: invalid overlay vendored path`);
    if (file.path.startsWith(`${OGM_DIR}/`)) return true;
    const pin = upstream.files[file.path];
    if (pin !== createHash('sha256').update(file.content).digest('hex'))
      throw new Error(`${file.path}: vendored upstream file does not match its source pin`);
    return false;
  });
}
