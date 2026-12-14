import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

it('reads the deployed web and API identities using the QA session', async () => {
  const web = 'a'.repeat(40);
  const api = 'b'.repeat(40);
  let unavailable = false;
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/catalog/identity' && request.headers.cookie === 'qa=test-cookie') {
      if (unavailable) response.writeHead(503).end(JSON.stringify({ error: 'catalog_unavailable' }));
      else response.end(JSON.stringify({ version: api }));
    } else if (request.url === '/ogm-build.json') {
      response.end(JSON.stringify({ sha: web }));
    } else {
      response.writeHead(403).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing test server address');
  const directory = await mkdtemp(join(tmpdir(), 'catalogue-identity-'));
  try {
    await writeFile(join(directory, 'api.env'), `OGM_APP_ORIGIN=http://127.0.0.1:${address.port}\n`);
    await writeFile(join(directory, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=qa\nOGM_QA_SESSION_COOKIE=test-cookie\n');
    const script = resolve(process.cwd(), '../../ops/bin/ogm-qa-catalogue-identity.ts');
    const result = await promisify(execFile)(process.execPath, [script], {
      env: { ...process.env, OGM_ENV_DIR: directory },
    });
    expect(result.stdout.trim()).toBe(`${web} ${api}`);
    expect(result.stderr).not.toContain('test-cookie');
    unavailable = true;
    await expect(
      promisify(execFile)(process.execPath, [script], { env: { ...process.env, OGM_ENV_DIR: directory } }),
    ).rejects.toMatchObject({ stderr: 'catalogue identity HTTP 503 catalogue index unavailable\n' });
  } finally {
    await new Promise<void>((done, fail) => server.close((error) => (error ? fail(error) : done())));
    await rm(directory, { recursive: true, force: true });
  }
});
