import { afterEach, expect, it, vi } from 'vitest';

import { editorAssetDraftKey, readChatAssets, stageChatAssets } from '../../features/build-chat/asset-draft';
import { signOut } from './auth';

afterEach(() => vi.unstubAllGlobals());

it('drops what waits attached in a chat with the account that signs out', async () => {
  const key = editorAssetDraftKey('g_1', 'main');
  stageChatAssets(key, [{ id: 'map/crypt/gravestone', name: 'Gravestone' }]);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{"success":true}', { headers: { 'content-type': 'application/json' } })),
  );
  await signOut();
  expect(readChatAssets(key)).toEqual([]);
});
