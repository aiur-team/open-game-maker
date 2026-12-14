import { describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';
import { hostControl } from '../src/qa/host-control.js';

describe('host controls', () => {
  it.each([
    ['host:confirm', /^confirm$/i],
    ['host:cancel', /^(cancel|back)$/i],
  ])('selects the visible shell button for %s', async (step, name) => {
    const tap = vi.fn();
    const button = { and: vi.fn(), filter: vi.fn(), first: vi.fn(), tap };
    button.and.mockReturnValue(button);
    button.filter.mockReturnValue(button);
    button.first.mockReturnValue(button);
    const locator = vi.fn().mockReturnValue(button);
    const getByRole = vi.fn().mockReturnValue(button);
    const target = hostControl({ locator, getByRole } as unknown as Page, step);
    await target?.tap();
    expect(getByRole).toHaveBeenCalledWith('button', { name });
    expect(locator).toHaveBeenCalledWith('button[data-action]');
    expect(button.filter).toHaveBeenCalledWith({ visible: true });
    expect(tap).toHaveBeenCalledOnce();
  });

  it('rejects unknown host controls clearly', () => {
    expect(() => hostControl({} as Page, 'host:unknown')).toThrow('unknown host control: unknown');
  });
});
