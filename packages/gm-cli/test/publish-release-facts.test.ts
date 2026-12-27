import { expect, it } from 'vitest';
import { readFacts } from '../src/publish-facts.js';

it('refuses to publish against an API that does not report the previous release', async () => {
  const request = async () => ({ status: 200, body: JSON.stringify({ game: { id: 'game', repo: { path: '' } } }) });
  await expect(readFacts('http://127.0.0.1:1', 'test', 'game', request, '/nonexistent')).rejects.toThrow(
    'Update the API before publishing',
  );
});
