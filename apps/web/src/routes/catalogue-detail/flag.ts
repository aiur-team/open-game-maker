import type { AssetBrowserItem } from '../../components/glass/asset-browser/types';
import { api, type ApiInit } from '../../lib/api/client';

// "Useful for a game" (#1524): the creator's note about a catalogue asset reaches the game's agent through the
// existing ticket conversation (aiur's per-ticket message, non-blocking). A game with no ticket in flight has no agent
// to read it yet, so the note goes to the Executor's thread with the game named, as a request to act on.

type Request = <T>(path: string, init?: ApiInit) => Promise<T>;
type Worker = { ticket: string; running?: boolean };

type FlaggedAsset = Pick<AssetBrowserItem, 'id' | 'name' | 'pack'>;
export type FlagDelivery = { via: 'ticket'; ticket: string } | { via: 'executor' };

export function flagText(asset: FlaggedAsset, game: string, note: string, origin: string): string {
  const link = `${origin}/all/catalogue/asset/${encodeURIComponent(asset.id)}`;
  return [
    `Useful for ${game}: ${asset.name} (${asset.pack})`,
    `Asset id: ${asset.id}`,
    `Preview: ${link}`,
    '',
    note.trim(),
  ].join('\n');
}

export async function sendFlag(
  input: { gameId: string; text: string; image?: File },
  request: Request = api,
  newId: () => string = () => crypto.randomUUID(),
): Promise<FlagDelivery> {
  const game = encodeURIComponent(input.gameId);
  const { workers = [] } = await request<{ workers?: Worker[] }>(`/games/${game}/workers`);
  const target = workers.find((worker) => worker.running) ?? workers[0];
  if (target) {
    const path = `/games/${game}/tickets/${encodeURIComponent(target.ticket)}/conversation`;
    const attachments = input.image ? [(await upload(request, `${path}/uploads`, input.image)).id] : undefined;
    await request(path, {
      method: 'POST',
      reauthenticate: true,
      json: { text: input.text, id: newId(), ...(attachments ? { attachments } : {}) },
    });
    return { via: 'ticket', ticket: target.ticket };
  }
  const attachments = input.image
    ? [
        {
          upload_id: (await upload(request, '/me/executor/thread/uploads', input.image)).upload_id,
          kind: 'image',
          mime_type: input.image.type,
        },
      ]
    : undefined;
  await request('/me/executor/thread/messages', {
    method: 'POST',
    reauthenticate: true,
    json: {
      text: input.text,
      client_request_id: `flag:${newId()}`,
      context: { game_id: input.gameId, screen: 'catalogue' },
      ...(attachments ? { attachments } : {}),
    },
  });
  return { via: 'executor' };
}

function upload(request: Request, path: string, file: File) {
  return request<{ id: string; upload_id: string }>(path, {
    method: 'POST',
    reauthenticate: true,
    headers: { 'content-type': file.type, 'x-file-name': encodeURIComponent(file.name) },
    body: file,
  });
}
