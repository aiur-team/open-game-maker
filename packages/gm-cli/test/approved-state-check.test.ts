import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { blobPath } from '@ogm/blob-store';
import type { ApprovedState } from '@ogm/contracts';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkApprovedState } from '../src/approved-state-check.js';
import { quoteAuthorizesApproval, relayAuthorizesApproval } from '../src/approved-decisions.js';
import type { GmContext } from '../src/command.js';
import { sha256 } from '../src/look/scope.js';

const temporary: string[] = [];
afterEach(() => temporary.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true })));

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ogm-approved-state-test-'));
  temporary.push(root);
  const game = join(root, 'games', 'locked');
  const blobRoot = join(root, 'blob-store');
  const git = (args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (path: string, data: string | Buffer) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  };
  const write = (path: string, data: string | Buffer) => put(join(game, path), data);
  const commit = () => {
    git(['add', 'games']);
    git(['-c', 'user.name=QA', '-c', 'user.email=qa@example.com', 'commit', '-m', 'fixture']);
    return git(['rev-parse', 'HEAD']);
  };
  const save = (bytes: Buffer): `sha256:${string}` => {
    const hash = `sha256:${sha256(bytes)}` as const;
    put(blobPath(blobRoot, hash), bytes);
    return hash;
  };
  git(['init', '-q']);
  write('gm.manifest.json', '{}');
  write('src/hud.ts', 'approved');
  const head = commit();
  const ctx: GmContext = {
    cwd: game,
    blobRoot,
    assetsRoot: null,
    skillsDir: null,
    blocklistFile: null,
    json: true,
    limit: 20,
    fields: null,
    config: { verifySoftwareGl: true, verifyQueue: false },
    out: vi.fn(),
    err: vi.fn(),
    emit: vi.fn(),
  };
  return { game, head, ctx, write, commit, save };
}

const approval = {
  id: 'meter',
  area: 'HUD',
  question: 'Keep this HUD?',
  why: 'Record the creator-selected meter and P2 colour.',
  options: [{ label: 'Approved', media: 'still' }],
  recommendation: 'Approved',
  sources: [],
  ticket: 3259,
  status: 'answered',
  answer: 'Keep this meter and purple fire.',
  answer_source: 'https://github.com/its-everdred/open-game-maker/issues/3259#issuecomment-1',
  answered_at: '2026-12-17',
};

function screen(meter: boolean, unrelatedChange = false) {
  const bytes = Buffer.alloc(390 * 844 * 3);
  for (let y = 12; y < 24 && meter; y++) {
    for (let x = 20; x < 47; x++) bytes[(y * 390 + x) * 3] = 222;
  }
  if (unrelatedChange) bytes.fill(255, 0, 390 * 3);
  return sharp(bytes, { raw: { channels: 3, width: 390, height: 844 } })
    .png()
    .toBuffer();
}

async function lockedScreen() {
  const f = fixture();
  const baseline = await screen(true);
  const entry = {
    ...approval,
    approved_state: {
      screen: 'battle-hud',
      head: f.head,
      still: f.save(baseline),
      scenario: 'versus-chain',
      viewport: 'phone-portrait',
      paths: ['src'],
      elements: [{ id: 'meter', x: 20, y: 12, w: 27, h: 12 }],
    } satisfies ApprovedState,
  };
  f.write('docs/decisions.json', JSON.stringify([entry]));
  return { ...f, base: f.commit(), entry };
}

describe('approved game state', () => {
  it('writes the side-by-side sheet and fails a round that drops an approved element', async () => {
    const f = await lockedScreen();
    f.write('src/hud.ts', 'meter removed');
    const good = await checkApprovedState(f.ctx, f.game, { base: f.base }, () => screen(true, true));
    expect(good.problems).toEqual([]);
    expect(good.sheets).toEqual([join(f.game, 'look/approved-state/battle-hud-390x844.png')]);
    const regression = await checkApprovedState(f.ctx, f.game, { base: f.base }, () => screen(false));
    expect(regression.problems).toEqual([expect.stringContaining('battle-hud/meter regressed')]);
  });

  it('rejects deletion of the approved decision before any capture', async () => {
    const f = await lockedScreen();
    rmSync(join(f.game, 'docs/decisions.json'));
    const capture = vi.fn();
    const result = await checkApprovedState(f.ctx, f.game, { base: f.base }, capture);
    expect(capture).not.toHaveBeenCalled();
    expect(result.problems).toEqual([expect.stringContaining('approval meter changed or disappeared')]);
  });

  it('refuses a clean candidate capture when the local dist cannot be verified', async () => {
    const f = await lockedScreen();
    f.write('src/hud.ts', 'meter removed');
    f.commit();
    const capture = vi.fn();
    const verifyBuild = vi.fn().mockResolvedValue({ fingerprint: null, error: 'old dist' });
    const result = await checkApprovedState(f.ctx, f.game, { base: f.base }, capture, undefined, verifyBuild);
    expect(capture).not.toHaveBeenCalled();
    expect(result.problems).toEqual([expect.stringContaining('candidate build verification failed: old dist')]);
  });

  it('requires words approving the named screen or each element', async () => {
    const { entry } = await lockedScreen();
    expect(quoteAuthorizesApproval({ ...entry, answer: 'Looks good.' })).toBe(false);
    expect(quoteAuthorizesApproval({ ...entry, answer: 'Keep the Battle HUD.' })).toBe(true);
    expect(quoteAuthorizesApproval({ ...entry, answer: 'I like the meter.' })).toBe(true);
    expect(quoteAuthorizesApproval({ ...entry, answer: 'I do not like the meter.' })).toBe(false);
  });

  it('accepts a short relay pick only when it is bound to the reviewed head and approved elements', async () => {
    const { entry } = await lockedScreen();
    const approval = { ...entry, answer: 'this works' };
    const relay = `Kevin, on the review page.\n\n- Approved \`battle-hud\` at \`${entry.approved_state.head}\` (\`meter\`): "this works"`;
    expect(relayAuthorizesApproval(relay, approval)).toBe(true);
    expect(relayAuthorizesApproval(relay.replace(entry.approved_state.head, '0'.repeat(40)), approval)).toBe(false);
    expect(relayAuthorizesApproval(relay.replace('`meter`', '`fighter`'), approval)).toBe(false);
    expect(relayAuthorizesApproval(relay.replace('Kevin', 'Executor'), approval)).toBe(false);
  });
});

describe('approved game media', () => {
  it('blocks a changed loading manifest slot even when the approved image remains in the build', async () => {
    const f = fixture();
    const original = Buffer.from('approved portrait');
    const path = 'media/loading-portrait.png';
    const entry = {
      ...approval,
      approved_media: {
        kind: 'image',
        head: f.head,
        path,
        slot: 'loading-portrait',
        sha256: f.save(original).slice(7),
      },
    };
    f.write('docs/decisions.json', JSON.stringify([entry]));
    const base = f.commit();
    f.write(`dist/${path}`, original);
    f.write('dist/manifest.json', JSON.stringify({ loading: { portrait: 'media/different.png' } }));
    const result = await checkApprovedState(f.ctx, f.game, { base });
    expect(result.problems).toEqual([expect.stringContaining('approved loading-portrait slot')]);
  });

  it('blocks media changes until an explicit sourced replacement retains the earlier decision', async () => {
    const f = fixture();
    const original = Buffer.from('approved trailer');
    const next = Buffer.from('new trailer');
    const path = 'media/trailer-landscape.mp4';
    const entry = {
      ...approval,
      approved_media: { kind: 'trailer' as const, head: f.head, path, sha256: f.save(original).slice(7) },
    };
    f.write('docs/decisions.json', JSON.stringify([entry]));
    const base = f.commit();
    f.write(`dist/${path}`, next);
    const result = await checkApprovedState(f.ctx, f.game, { base });
    expect(result.problems).toEqual([expect.stringContaining('differs from the approved original')]);
    const replacement = {
      ...entry,
      id: 'new-trailer',
      answer: 'Replace that trailer with the new cut.',
      answer_source: 'https://github.com/its-everdred/open-game-maker/issues/3259#issuecomment-2',
      answered_at: '2026-12-18',
      approved_media: { ...entry.approved_media, sha256: f.save(next).slice(7), replaces: entry.id },
    };
    expect(quoteAuthorizesApproval(replacement, entry)).toBe(true);
    expect(quoteAuthorizesApproval({ ...replacement, answer: 'Did we replace the trailer?' }, entry)).toBe(false);
    expect(quoteAuthorizesApproval({ ...replacement, answer: 'The trailer needs changes.' }, entry)).toBe(false);
    f.write('docs/decisions.json', JSON.stringify([entry, replacement]));
    const verify = vi.fn();
    const revised = await checkApprovedState(f.ctx, f.game, { base }, undefined, verify);
    expect(verify).toHaveBeenCalledWith(
      expect.objectContaining({ id: replacement.id, answer_source: replacement.answer_source }),
      expect.objectContaining({ id: entry.id }),
    );
    expect(revised.problems).toEqual([]);
  });
});
