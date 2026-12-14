import { readFileSync } from 'node:fs';

import { externalMedia } from '../src/commands/aiur-media.js';

// No API test reaches the network: an aiur Command's outside media URL (`https://example.test/a.png`) is served by this
// stand-in, a real PNG for a picture and a few bytes of the right type otherwise. Tests about the copy itself replace
// it; external-media.test.ts tests the real fetch against a local server.
const PNG = readFileSync(new URL('./build-chat/fixtures/tiny.png', import.meta.url));
const TYPES: Record<string, string> = { png: 'image/png', mp4: 'video/mp4', ogg: 'audio/ogg', mp3: 'audio/mpeg' };

export const fakeExternalMedia: typeof externalMedia.fetch = async (raw, options) => {
  const mime = TYPES[raw.split('.').pop() ?? ''] ?? 'application/octet-stream';
  if (!options.accept.some((prefix) => mime.startsWith(prefix))) throw new Error('type not allowed');
  return { mime, body: new Response(mime === 'image/png' ? PNG : new Uint8Array([1, 2, 3])).body! };
};

externalMedia.fetch = fakeExternalMedia;
