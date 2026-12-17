import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { reviewFingerprint, updateUncarded } from './uncarded-audit.ts';

it('alerts once per missing ticket and clears only after the card is published', () => {
  const state = mkdtempSync(join(tmpdir(), 'review-uncarded-'));
  const attention = join(state, 'attention');
  const ticket = { repo: 'core', ticket: 2880 };
  const published = { ...ticket, reviewAudit: reviewFingerprint(ticket) };
  const audit = () => JSON.parse(readFileSync(join(state, 'uncarded-reviews.json'), 'utf8'));
  try {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T00:00:00Z'));
    updateUncarded(state, attention, [ticket, ticket], []);
    updateUncarded(state, attention, [ticket], []);
    expect(audit()).toMatchObject({ count: 1, tickets: ['core#2880'] });
    expect(readFileSync(attention, 'utf8').trim().split('\n')).toHaveLength(1);
    updateUncarded(state, attention, [ticket], [ticket], true);
    expect(audit().count).toBe(1); // An older card for the same ticket is not this round.
    updateUncarded(state, attention, [ticket], [published], true);
    expect(audit()).toMatchObject({ count: 0, tickets: [], alerted: [] });
    expect(audit().zeroSince).toBe('2026-12-17T00:00:00.000Z');
    updateUncarded(state, attention, [ticket], [ticket]);
    expect(audit().count).toBe(1); // A retained older card cannot stand in for the confirmed round.
    updateUncarded(state, attention, [ticket], [published], true);
    vi.setSystemTime(Date.now() + 601_000);
    updateUncarded(state, attention, [{ ...ticket, at: '2026-12-17T00:10:01Z' }], [published]);
    expect(audit().zeroSince).toBe('2026-12-17T00:10:01.000Z');
    updateUncarded(state, attention, [{ ...ticket, requiresPlay: true }], [published]);
    expect(audit().count).toBe(1); // A new gameplay requirement needs its own verified card.
    updateUncarded(state, attention, [ticket], [published], true);
    updateUncarded(state, attention, [{ ...ticket, take: 'A new round' }], [published]);
    expect(audit().count).toBe(1);
    expect(readFileSync(attention, 'utf8').trim().split('\n')).toHaveLength(4);
  } finally {
    vi.useRealTimers();
    rmSync(state, { recursive: true, force: true });
  }
});
