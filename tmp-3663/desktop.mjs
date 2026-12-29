// Desktop Safari through Apple's safaridriver: a new session (a fresh, empty profile) for each run.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const tag = process.argv[2];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const driver = spawn('safaridriver', ['-p', '4444'], { stdio: 'inherit' });
await wait(2000);
async function call(method, path, body) {
  const res = await fetch(`http://127.0.0.1:4444${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const { value } = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(value));
  return value;
}
async function reported(file) {
  for (let i = 0; i < 160 && !existsSync(file); i++) await wait(250);
  if (!existsSync(file)) throw new Error(`no ${file}`);
}
const runs = [['ticket-1', ''], ['ticket-2', ''], ['ticket-3', ''], ['host-1', '&layer=host'], ['host-2', '&layer=host'], ['host-3', '&layer=host'], ['selftest', '&break=1']];
for (const [name, query] of runs) {
  const id = `${tag}-${name}`;
  const { sessionId, capabilities } = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
  const shot = async (file) => writeFileSync(file, Buffer.from(await call('GET', `/session/${sessionId}/screenshot`), 'base64'));
  await call('POST', `/session/${sessionId}/url`, { url: `http://127.0.0.1:3663/?unit=set&hold=6000&id=${id}${query}` });
  await reported(`results/${id}.mid.json`);
  execFileSync('screencapture', ['-x', `results/${id}.mid.screen.png`]);
  await shot(`results/${id}.mid.png`);
  await reported(`results/${id}.done.json`);
  await wait(500);
  await shot(`results/${id}.png`);
  console.log(id, capabilities.browserVersion, JSON.parse(readFileSync(`results/${id}.done.json`, 'utf8')).verdict);
  await call('DELETE', `/session/${sessionId}`);
}
driver.kill();
process.exit(0);
