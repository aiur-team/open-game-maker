// A stand-in for the part of Cloudflare's API that ogm-app-deploy uses through wrangler (ops/test/app-deploy.sh).
// It keeps versions and the live one in the state file, and lists every call there.
// usage: fake-cloudflare.mjs <state.json>   prints the API's base URL
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import process from 'node:process';
import { URL } from 'node:url';

const state = { live: null, versions: {}, calls: [] };
const created_on = '2026-12-22T00:00:00.000Z';
const details = (id) => ({
  id,
  number: Object.keys(state.versions).indexOf(id) + 1,
  metadata: { created_on, source: 'wrangler', author_email: 'qa@example.com' },
  annotations: state.versions[id].tag ? { 'workers/tag': state.versions[id].tag } : {},
  resources: { bindings: [], script: {}, script_runtime: {} },
});

/** The upload's `metadata` part holds its bindings and annotations. */
async function addVersion(type, body) {
  const form = await new globalThis.Response(body, { headers: { 'content-type': type } }).formData();
  const part = form.get('metadata');
  const { annotations, bindings } = JSON.parse(typeof part === 'string' ? part : await part.text());
  const id = globalThis.crypto.randomUUID();
  const api = bindings.find(({ name }) => name === 'API_ORIGIN')?.text;
  state.versions[id] = { tag: annotations?.['workers/tag'] ?? null, api };
  return id;
}

async function answer(method, path, type, body) {
  if (path === '' && method === 'PUT') {
    state.live = await addVersion(type, body);
    return { id: 'ogm-app', tag: 't', deployment_id: state.live, startup_time_ms: 1 };
  }
  if (path === '/assets-upload-session') return { jwt: 'done', buckets: [] };
  if (!state.live) return undefined;
  if (path === '/versions' && method === 'POST')
    return { id: await addVersion(type, body), startup_time_ms: 1, metadata: { has_preview: true } };
  if (path.startsWith('/versions/')) return details(path.slice('/versions/'.length));
  if (path === '/deployments' && method === 'POST') {
    state.live = JSON.parse(body).versions[0].version_id;
    return { id: 'deployment' };
  }
  if (path === '/deployments')
    return {
      deployments: [{ id: 'deployment', created_on, versions: [{ version_id: state.live, percentage: 100 }] }],
    };
  if (path === '/subdomain') return { enabled: false, previews_enabled: true };
  return {};
}

const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', async () => {
    const { pathname } = new URL(req.url, 'http://api');
    state.calls.push(`${req.method} ${pathname}`);
    const [, kind, path] = /\/workers\/(scripts|services|workers)\/ogm-app(.*)$/u.exec(pathname) ?? [];
    let result = await answer(req.method, path ?? '', req.headers['content-type'], globalThis.Buffer.concat(chunks));
    if (result && kind === 'workers')
      result = { subdomain: { previews_enabled: true, preview_url_suffix: '-ogm-app.example.workers.dev' } };
    if (result && kind === 'services')
      result = { default_environment: { environment: 'production', script: { last_deployed_from: 'wrangler' } } };
    writeFileSync(process.argv[2], JSON.stringify(state));
    const errors = result ? [] : [{ code: 10007, message: 'This Worker does not exist on your account.' }];
    res.writeHead(result ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ success: !!result, errors, messages: [], result: result ?? null }));
  });
});
server.listen(0, '127.0.0.1', () => process.stdout.write(`http://127.0.0.1:${server.address().port}\n`));
