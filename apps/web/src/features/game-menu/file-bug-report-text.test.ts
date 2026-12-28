import { expect, it, vi } from 'vitest';
import { fileBug, REPORT_TEXT_MAX } from './file-bug';

const target = { gameId: 'g1', branchId: 'main' };
const bug = { text: 'The goblin froze', log: 'game g1\nbuild b1', attempt: 'a1' };

it('does not append a partial diagnostic header to a long player description', async () => {
  const report = vi.fn().mockResolvedValue({ reportId: 'r1' });
  const text = 'x'.repeat(REPORT_TEXT_MAX - 12);
  const log = 'time 2026-12-14T12:00:00.000Z\ngame g1\nbuild b1\nmode play\nbridge ready';
  await fileBug({ admit: vi.fn(), report }, { ...target, owner: false }, { ...bug, text, log });
  expect(report).toHaveBeenCalledWith(expect.objectContaining({ text }));
});

it("keeps an owner's bug on production without asking for an agent (#3723)", async () => {
  const admit = vi.fn();
  const report = vi.fn().mockResolvedValue({ reportId: 'r1', storedOnly: true });
  expect(await fileBug({ admit, report }, { ...target, owner: true }, bug)).toEqual({});
  expect(admit).not.toHaveBeenCalled();
});
