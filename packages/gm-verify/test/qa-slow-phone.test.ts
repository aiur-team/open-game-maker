import { describe, expect, it } from 'vitest';

import {
  buildSlowPhoneReport,
  classifySlowPhoneFile,
  estimateSlow4gMs,
  formatSlowPhoneReport,
  type SlowPhoneFile,
} from '../src/qa/slow-phone.js';

function file(path: string, bytes: number, extra: Partial<SlowPhoneFile> = {}): SlowPhoneFile {
  return { path, bytes, rawBytes: bytes, compressed: true, ...extra };
}

describe('slow-phone report', () => {
  it('totals the bytes and lists the ten largest files, biggest first', () => {
    const files = Array.from({ length: 12 }, (_, i) => file(`f${i}.bin`, (i + 1) * 100));
    const report = buildSlowPhoneReport('dist', files);
    expect(report.totalBytes).toBe(7800);
    expect(report.fileCount).toBe(12);
    expect(report.largest.map((f) => f.path)).toEqual(
      ['f11', 'f10', 'f9', 'f8', 'f7', 'f6', 'f5', 'f4', 'f3', 'f2'].map((name) => `${name}.bin`),
    );
    expect(report.verdict).toBe('pass');
  });

  it('estimates slow 4G from bytes and file count only', () => {
    // 1 MB at 1.6 Mbit/s is 5 s of transfer; 1 file is one 150 ms round trip.
    expect(estimateSlow4gMs(1_000_000, 1)).toBe(5_150);
    // 7 files: the document, then one wave of 6 parallel requests.
    expect(estimateSlow4gMs(0, 7)).toBe(300);
    expect(estimateSlow4gMs(0, 0)).toBe(0);
    const a = buildSlowPhoneReport('dist', [file('a.js', 400_000), file('b.js', 600_000)]);
    const b = buildSlowPhoneReport('dist', [file('b.js', 600_000), file('a.js', 400_000)]);
    expect(a.slow4gMs).toBe(b.slow4gMs);
  });

  it('lists a compressible file sent without a .br beside it, and not a compressed or binary one', () => {
    const raw = classifySlowPhoneFile({ path: 'assets/sounds/hit.wav', bytes: 900, rawBytes: 900, compressed: false });
    const packed = classifySlowPhoneFile({ path: 'game.wasm', bytes: 300, rawBytes: 900, compressed: true });
    const png = classifySlowPhoneFile({ path: 'art/hero.png', bytes: 500, rawBytes: 500, compressed: false });
    expect(raw.uncompressed).toBe(true);
    expect(packed.uncompressed).toBeUndefined();
    expect(png.uncompressed).toBeUndefined();
    const report = buildSlowPhoneReport('dist', [raw, packed, png]);
    expect(report.uncompressed.map((f) => f.path)).toEqual(['assets/sounds/hit.wav']);
  });

  it('lists files made for another screen size, from the manifest tiers or the file name', () => {
    const tier = classifySlowPhoneFile(
      { path: 'art/hero-4k.png', bytes: 5, rawBytes: 5, compressed: false },
      { tiers: ['desktop'], ids: ['hero'] },
    );
    const named = classifySlowPhoneFile({ path: 'art/bg-2048w.webp', bytes: 4, rawBytes: 4, compressed: false });
    const phone = classifySlowPhoneFile(
      { path: 'art/hero-low.png', bytes: 3, rawBytes: 3, compressed: false },
      { tiers: ['low'], ids: ['hero'] },
    );
    expect(tier.otherScreenSize).toBe('desktop tier');
    expect(named.otherScreenSize).toBe('for 2048w');
    expect(phone.otherScreenSize).toBeUndefined();
    const report = buildSlowPhoneReport('dist', [tier, named, phone]);
    expect(report.otherScreenSize.map((f) => f.path).sort()).toEqual(['art/bg-2048w.webp', 'art/hero-4k.png']);
  });

  it('fails over the budget, and names the budget', () => {
    const files = [file('a.js', 1_500_000), file('b.bin', 600_000)];
    const over = buildSlowPhoneReport('dist', files, { budgetMb: 2 });
    expect(over.verdict).toBe('fail');
    expect(over.failures[0]).toContain('exceeds budget 2 MB');
    expect(buildSlowPhoneReport('dist', files, { budgetMb: 2.1 }).verdict).toBe('pass');
    expect(buildSlowPhoneReport('dist', files).verdict).toBe('pass');
  });

  it('fails a build more than 10 % larger than --good, and names the sounds that were added', () => {
    const good = buildSlowPhoneReport('good', [file('game.js', 1_000_000)]);
    const grown = [file('game.js', 1_000_000), file('sounds/music.ogg', 150_000, { ids: ['music-menu'] })];
    const report = buildSlowPhoneReport('dist', grown, { good });
    expect(report.verdict).toBe('fail');
    expect(report.comparison?.exceeded).toBe(true);
    expect(report.comparison?.addedOrGrown).toEqual([
      { path: 'sounds/music.ogg', bytes: 150_000, deltaBytes: 150_000, ids: ['music-menu'] },
    ]);
    expect(formatSlowPhoneReport(report).join('\n')).toContain('+150.0 KB  sounds/music.ogg (music-menu)');
  });

  it('compares a bundle with its older version, not as a new file, when only its hash changed', () => {
    const good = buildSlowPhoneReport('good', [file('assets/index-DrgfVnG4.js', 1_000_000)]);
    const next = [file('assets/index-qJ6eCf_1.js', 1_000_200), file('a/hit.mp3', 150_000)];
    expect(buildSlowPhoneReport('dist', next, { good }).comparison?.addedOrGrown).toEqual([
      { path: 'a/hit.mp3', bytes: 150_000, deltaBytes: 150_000 },
      { path: 'assets/index-qJ6eCf_1.js', bytes: 1_000_200, deltaBytes: 200 },
    ]);
  });

  it('passes exactly 10 % larger than --good and fails one byte more', () => {
    const good = buildSlowPhoneReport('good', [file('game.js', 1_000_000)]);
    expect(buildSlowPhoneReport('dist', [file('game.js', 1_100_000)], { good }).verdict).toBe('pass');
    expect(buildSlowPhoneReport('dist', [file('game.js', 1_100_001)], { good }).verdict).toBe('fail');
  });

  it('gives the same report for the same files on every run', () => {
    const files = [file('a.js', 123_456), file('b.js', 654_321), file('c.json', 9_999, { compressed: false })];
    expect(buildSlowPhoneReport('dist', files)).toEqual(buildSlowPhoneReport('dist', [...files].reverse()));
  });
});
