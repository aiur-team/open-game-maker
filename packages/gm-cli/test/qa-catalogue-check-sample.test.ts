import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { EXIT, type GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/catalogue-check.js';

const { checkCatalogueBrowse, launchWebkit } = vi.hoisted(() => ({
  checkCatalogueBrowse: vi.fn(),
  launchWebkit: vi.fn(),
}));
vi.mock('@ogm/gm-verify', () => ({ launchWebkit }));
vi.mock('../src/qa-catalogue-browse.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/qa-catalogue-browse.js')>()),
  checkCatalogueBrowse,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const app = 'https://app.example.test';

/** Ten audio assets per audio kind; returns the ids whose detail screen was opened. */
function harness(
  root: string,
  { bare, failing, collection }: { bare?: string; failing?: string; collection?: string } = {},
) {
  writeFileSync(join(root, 'api.env'), `OGM_APP_ORIGIN=${app}\n`);
  writeFileSync(join(root, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=regular\n');
  writeFileSync(join(root, 'qa-health-owner.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=owner\n');
  checkCatalogueBrowse.mockResolvedValue({ before: 2, after: 1, models: 1, missingCovers: [] });
  const out: string[] = [];
  const ctx: GmContext = {
    cwd: root,
    assetsRoot: null,
    skillsDir: null,
    config: { verifySoftwareGl: true, verifyQueue: true },
    json: false,
    limit: 10,
    fields: null,
    out: (line: string) => void out.push(line),
    err: (line: string) => void out.push(line),
    emit() {},
    blobRoot: null,
    blocklistFile: null,
    env: { OGM_ENV_DIR: root, OGM_QA_ROOT: root },
  };
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === `${app}/ogm-build.json`) return Response.json({ sha: 'a'.repeat(40) });
    if (url === `${app}/api/catalog/identity`)
      return Response.json({ generation: 'current', version: 'api', startedAtMs: 1 });
    throw new Error(`Unexpected QA request ${url}`);
  });
  const get = async (url: string) => {
    const kind = new URL(url).searchParams.get('kind')!;
    const assets = Array.from({ length: 10 }, (_, i) => ({
      id: `${kind}-${i}`,
      title: `${kind} ${i}`,
      kind,
      previews: [bare, collection].includes(`${kind}-${i}`) ? {} : { clip: 'c' },
      ...(`${kind}-${i}` === collection ? { cardType: 'collection' } : {}),
    }));
    return { ok: () => true, json: async () => ({ assets, nextCursor: null }) };
  };
  const opened: string[] = [];
  const rows = new Map<string, unknown>(); // the track title each opened asset's page is expected to show
  let current = '';
  const control = { waitFor: vi.fn().mockResolvedValue(undefined), click: vi.fn() };
  const page = {
    on: vi.fn(),
    isClosed: () => false,
    route: vi.fn(),
    unroute: vi.fn(),
    goto: vi.fn(async (url: string) => {
      current = decodeURIComponent(url.split('/').pop()!);
      opened.push(current);
    }),
    waitForResponse: vi.fn(async () => {
      await Promise.resolve();
      if (current === failing) return { ok: () => false, status: () => 404 };
      return { ok: () => true, json: async () => ({ id: current }) };
    }),
    locator: () => ({
      first: () => ({
        filter: ({ hasText }: { hasText: unknown }) => {
          rows.set(current, hasText);
          return control;
        },
      }),
    }),
    getByRole: () => control,
    waitForFunction: vi.fn(),
  };
  const context = {
    on: vi.fn(),
    addCookies: vi.fn(),
    newPage: vi.fn().mockResolvedValue(page),
    request: { get },
    close: vi.fn(),
  };
  launchWebkit.mockResolvedValue({
    newContext: vi.fn().mockResolvedValue(context),
    isConnected: () => true,
    close: vi.fn().mockResolvedValue(undefined),
  });
  return { ctx, out, opened, rows };
}

it('samples 3 audio per category, then only changed ones, and --full checks everything', async () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-catalogue-sample-'));
  try {
    const run = harness(root);
    expect(await command.run(run.ctx, [], {})).toBe(EXIT.ok);
    expect(run.opened).toHaveLength(9);
    expect(run.opened).toEqual(expect.arrayContaining(['music-0', 'music-9', 'sfx-0', 'voice-9']));
    expect(run.out).toContain('sampled audit: 3 audio per category plus those changed since the last pass');
    const snapshot = JSON.parse(readFileSync(join(root, 'catalogue', 'audio-snapshot.json'), 'utf8')) as Record<
      string,
      Record<string, string>
    >;
    expect(Object.keys(snapshot.music!)).toHaveLength(10);

    snapshot.sfx!['sfx-4'] = 'changed';
    writeFileSync(join(root, 'catalogue', 'audio-snapshot.json'), JSON.stringify(snapshot));
    const again = harness(root);
    expect(await command.run(again.ctx, [], {})).toBe(EXIT.ok);
    expect(again.opened).toHaveLength(10);
    expect(again.opened).toContain('sfx-4');

    const full = harness(root);
    expect(await command.run(full.ctx, [], { full: true })).toBe(EXIT.ok);
    expect(full.opened).toHaveLength(30);
    expect(full.out).toContain('full audit of every audio asset');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('stops a sampled audit at its time limit with a partial report, not a failure', async () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-catalogue-sample-'));
  try {
    const run = harness(root);
    let clock = 0;
    // Each reading of the clock moves it on a minute, so the 5 minute limit falls inside the audit.
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 60_000));
    expect(await command.run(run.ctx, [], {})).toBe(EXIT.ok);
    expect(run.opened.length).toBeGreaterThan(0);
    expect(run.opened.length).toBeLessThan(9);
    expect(run.out.find((line) => line.includes('partial: the 5 min limit stopped it before'))).toBeTruthy();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('fails an audio asset without any preview at once, without opening it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-catalogue-sample-'));
  try {
    const run = harness(root, { bare: 'sfx-0' });
    expect(await command.run(run.ctx, [], {})).toBe(EXIT.failed);
    expect(run.opened).not.toContain('sfx-0');
    expect(run.out).toContain('SFX: opening audio 1 of 3 failed: sfx-0 has no audio preview (catalogue data)');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('opens a failed audio asset again on the next sampled run, even when it did not change', async () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-catalogue-sample-'));
  try {
    expect(await command.run(harness(root).ctx, [], {})).toBe(EXIT.ok);
    // music-4 is not one of the 3 spread samples; mark it changed so it is opened, and let it fail.
    const path = join(root, 'catalogue', 'audio-snapshot.json');
    const snapshot = JSON.parse(readFileSync(path, 'utf8')) as Record<string, Record<string, string>>;
    snapshot.music!['music-4'] = 'changed';
    writeFileSync(path, JSON.stringify(snapshot));
    const failed = harness(root, { failing: 'music-4' });
    expect(await command.run(failed.ctx, [], {})).toBe(EXIT.failed);
    expect(failed.opened).toContain('music-4');
    const again = harness(root);
    expect(await command.run(again.ctx, [], {})).toBe(EXIT.ok);
    expect(again.opened).toContain('music-4');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('accepts any track row for a collection card and the exact title for a single sound', async () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-catalogue-sample-'));
  try {
    const run = harness(root, { collection: 'music-0' });
    expect(await command.run(run.ctx, [], {})).toBe(EXIT.ok);
    expect(run.rows.get('music-0')).toEqual(/\S/);
    expect(run.rows.get('music-9')).toBe('music 9');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
