import { describe, expect, it, vi } from 'vitest';
import { flagText, sendFlag } from './flag';

const asset = { id: 'kenney/sword-01', title: 'Sword', pack: 'Kenney Weapons' };

describe('flagText', () => {
  it('carries the asset id, its preview link and the note, so the agent can find the asset', () => {
    const text = flagText(asset, 'Dusk Helm', '  heavy swing for the boss  ', 'https://app.example');
    expect(text).toContain('Useful for Dusk Helm: Sword (Kenney Weapons)');
    expect(text).toContain('Asset id: kenney/sword-01');
    expect(text).toContain('Preview: https://app.example/all/catalogue/asset/kenney%2Fsword-01');
    expect(text.endsWith('heavy swing for the boss')).toBe(true);
  });
});

describe('sendFlag', () => {
  it("posts to the game's running ticket ahead of one waiting in review", async () => {
    const request = vi.fn(async (path: string) =>
      path.endsWith('/workers') ? { workers: [{ ticket: '12' }, { ticket: '34', running: true }] } : {},
    );
    const delivery = await sendFlag({ gameId: 'g 1', text: 'note' }, request as never, () => 'id-1');
    expect(delivery).toEqual({ via: 'ticket', ticket: '34' });
    expect(request).toHaveBeenLastCalledWith('/games/g%201/tickets/34/conversation', {
      method: 'POST',
      reauthenticate: true,
      json: { text: 'note', id: 'id-1' },
    });
  });

  it('uploads an attached image to the ticket and sends its id with the note', async () => {
    const image = new File(['x'], 'shot.png', { type: 'image/png' });
    const request = vi.fn(async (path: string) => {
      if (path.endsWith('/workers')) return { workers: [{ ticket: '12' }] };
      if (path.endsWith('/uploads')) return { id: 'up-1' };
      return {};
    });
    await sendFlag({ gameId: 'g', text: 'note', image }, request as never, () => 'id-2');
    expect(request).toHaveBeenCalledWith(
      '/games/g/tickets/12/conversation/uploads',
      expect.objectContaining({ method: 'POST', body: image }),
    );
    expect(request).toHaveBeenLastCalledWith(
      '/games/g/tickets/12/conversation',
      expect.objectContaining({ json: { text: 'note', id: 'id-2', attachments: ['up-1'] } }),
    );
  });

  it('names the game to the Executor when it has no ticket in flight, so the note is not lost', async () => {
    const request = vi.fn(async (path: string) => (path.endsWith('/workers') ? { workers: [] } : {}));
    const delivery = await sendFlag({ gameId: 'g', text: 'note' }, request as never, () => 'id-3');
    expect(delivery).toEqual({ via: 'executor' });
    expect(request).toHaveBeenLastCalledWith('/me/executor/thread/messages', {
      method: 'POST',
      reauthenticate: true,
      json: { text: 'note', client_request_id: 'flag:id-3', context: { game_id: 'g', screen: 'catalogue' } },
    });
  });
});
