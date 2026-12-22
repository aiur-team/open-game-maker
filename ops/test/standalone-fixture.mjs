import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { blobBytes, blobHash, writeBlobFixture } from './standalone-input-fixture.mjs';

const script = resolve(fileURLToPath(new URL('../executor/standalone-ci.mjs', import.meta.url)));
const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
const realPnpm = execFileSync('which', ['pnpm'], { encoding: 'utf8' }).trim();
const corepack = process.env.COREPACK_HOME || join(process.env.HOME, '.cache/node/corepack');
const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH || join(process.env.HOME, '.cache/ms-playwright');
const json = (path, value) => writeFileSync(path, JSON.stringify(value));
const executable = (path, text) => writeFileSync(path, `#!/usr/bin/env node\n${text}\n`, { mode: 0o755 });

function installTools({ dir, bin, bare, meta, factsPath, calls, assets, blobs, unrelated, data, realGates }) {
  const identity = ['a', 'b', 'c'].map((letter) => letter.repeat(40)).join(' ');
  const stateModule = new URL('../bin/game-health-state.ts', import.meta.url).href;
  const cli = fileURLToPath(new URL('../../packages/gm-cli/dist/index.js', import.meta.url));
  executable(join(bin, 'health-identity'), `console.log(${JSON.stringify(identity)});`);
  executable(
    join(bin, 'git'),
    `const {spawnSync}=require('node:child_process'); let args=process.argv.slice(2); if(args.includes('fetch')) args=['-c',${JSON.stringify(`url.file://${bare}.insteadOf=https://github.com/example/lantern.git`)},...args]; const r=spawnSync(${JSON.stringify(realGit)},args,{stdio:'inherit'}); process.exit(r.status ?? 1);`,
  );
  executable(
    join(bin, 'gh'),
    `const fs=require('node:fs'); if(process.argv[2]==='repo') console.log(JSON.stringify({visibility:fs.existsSync(${JSON.stringify(join(dir, 'visibility-drift'))})?'PUBLIC':'PRIVATE'})); else process.stdout.write(fs.readFileSync(${JSON.stringify(meta)},'utf8'));`,
  );
  executable(
    join(bin, 'systemd-run'),
    `const fs=require('node:fs'); const {spawnSync}=require('node:child_process'); const a=process.argv.slice(2); const i=a.indexOf('--')+1; if(${JSON.stringify(realGates)}&&!a.includes('--property=MemoryMax=4G')) process.exit(1); if(a.includes('--property=MemoryMax=4G')&&process.env.DBUS_SESSION_BUS_ADDRESS!=='unix:path=/fixture') process.exit(31); if(a.includes('--property=MemoryMax=4G')&&a.includes('--property=TasksMax=512')) fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({ciScope:a})+'\\n'); const r=spawnSync(a[i],a.slice(i+1),{encoding:'utf8'}); process.stdout.write(r.stderr||''); process.stdout.write(r.stdout||''); process.exit(r.status??1);`,
  );
  executable(
    join(bin, 'pnpm'),
    `const fs=require('node:fs'); const a=process.argv.slice(2); if(${JSON.stringify(realGates)}) {fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({realStep:a})+'\\n'); const r=require('node:child_process').spawnSync(${JSON.stringify(realPnpm)},a,{stdio:'inherit',env:{...process.env,COREPACK_HOME:${JSON.stringify(corepack)},COREPACK_ENABLE_NETWORK:'0'}}); process.exit(r.status??1)} if(a[0]==='store'){ console.log(${JSON.stringify(join(dir, 'store'))}); process.exit(0) } if(fs.readFileSync('source.txt','utf8')!=='candidate\\n'||fs.readFileSync('base-only.txt','utf8')!=='base update\\n') process.exit(25); if(a[0]==='install'&&(!a.includes('--offline')||!a.includes('--frozen-lockfile'))) process.exit(26); if(a.includes('test')&&!fs.existsSync('.gm/fixture-built')) process.exit(27); if(a.includes('lint')&&fs.existsSync(${JSON.stringify(join(dir, 'prebuild-dist'))})){fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/stale.html','stale')} if(a.includes('build')) {fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({productionBuild:true,priorDist:fs.existsSync('dist')})+'\\n');fs.mkdirSync('.gm',{recursive:true}); fs.mkdirSync('dist',{recursive:true}); fs.writeFileSync('dist/index.html','fixture'); fs.writeFileSync('.gm/fixture-built','yes'); if(fs.existsSync(${JSON.stringify(join(dir, 'dist-link'))})) {fs.rmSync('dist',{recursive:true});fs.symlinkSync(${JSON.stringify(assets)},'dist','dir');}} if(a.includes('test')&&a[0]==='run'&&fs.existsSync(${JSON.stringify(join(dir, 'dist-mutate'))})) fs.appendFileSync('dist/index.html','changed'); console.log('fixture gate output'); fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({step:a,cwd:process.cwd(),nodeEnv:process.env.NODE_ENV})+'\\n'); const f=${JSON.stringify(join(dir, 'fail'))}; if(fs.existsSync(f)&&a.includes(fs.readFileSync(f,'utf8'))) process.exit(1); const m=${JSON.stringify(join(dir, 'mutate'))}; if(fs.existsSync(m)&&a.includes('lint')) fs.appendFileSync('source.txt','changed'); if(fs.existsSync(${JSON.stringify(join(dir, 'ignored'))})&&a.includes('lint')) fs.writeFileSync('sneaky.txt','ignored input'); const drift=${JSON.stringify(join(dir, 'drift'))}; if(fs.existsSync(drift)&&a.includes('lint')) { const p=JSON.parse(fs.readFileSync(${JSON.stringify(meta)})); p.headRefOid='c'.repeat(40); fs.writeFileSync(${JSON.stringify(meta)},JSON.stringify(p)); }`,
  );
  executable(
    join(bin, 'npm'),
    `const fs=require('node:fs'); const a=process.argv.slice(2); if(a[0]==='ci'&&(!a.includes('--offline')||!a.includes('--include=dev'))) process.exit(26); if(a.includes('test')&&!fs.existsSync('.gm/fixture-built')) process.exit(27); if(a.includes('build')||a.includes('ogm:test-build')) {fs.mkdirSync('.gm',{recursive:true}); fs.mkdirSync('dist',{recursive:true}); fs.writeFileSync('dist/index.html','fixture'); fs.writeFileSync('.gm/fixture-built','yes');} fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({npm:a,nodeEnv:process.env.NODE_ENV})+'\\n');`,
  );
  executable(
    join(bin, 'codex'),
    `const fs=require('node:fs'); const {spawnSync}=require('node:child_process'); if(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || process.env.DBUS_SESSION_BUS_ADDRESS) process.exit(23); const profile=fs.readFileSync(process.env.CODEX_HOME+'/config.toml','utf8'); for(const p of ${JSON.stringify([assets, blobs, unrelated])}) if(!profile.includes(JSON.stringify(p)+' = "deny"')) process.exit(28); if(fs.existsSync(${JSON.stringify(join(dir, 'require-data-mask'))})&&!profile.includes(JSON.stringify(${JSON.stringify(data)})+' = "deny"')) process.exit(34); if(profile.includes(JSON.stringify(${JSON.stringify(join(dir, 'store'))})+' = "write"')) process.exit(29); const a=process.argv.slice(2); if(a.includes('check')&&a.includes('boot')) { fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({ready:a})+'\\n'); if(fs.existsSync(${JSON.stringify(join(dir, 'ready-fail'))})) process.exit(30); if(${JSON.stringify(realGates)}) {const i=a.findIndex(x=>x.endsWith('/trusted-ready.mjs')); const scratch=require('node:path').dirname(require('node:path').dirname(a[i])); const flags=['--permission','--allow-child-process','--allow-fs-read='+scratch,'--allow-fs-write='+scratch,'--allow-fs-read='+${JSON.stringify(browsers)},'--allow-fs-read=/usr','--allow-fs-read=/etc','--allow-fs-read=/proc','--allow-fs-read=/run','--allow-fs-read=/dev','--allow-fs-read=/sys']; const r=spawnSync(process.execPath,[...flags,...a.slice(i)],{stdio:'inherit',env:{...process.env,PLAYWRIGHT_BROWSERS_PATH:${JSON.stringify(browsers)},GM_VERIFY_SOFTWARE_GL:'1'}});process.exit(r.status??1)} fs.mkdirSync('shots/boot',{recursive:true}); fs.writeFileSync('shots/boot/phone.png','synthetic'); process.exit(0) } const i=a.findIndex(x=>x.endsWith('/pnpm')||x.endsWith('/npm')); if(i<0) process.exit(24); const r=spawnSync(a[i],a.slice(i+1),{stdio:'inherit'}); process.exit(r.status ?? 1);`,
  );
  const publisher = join(bin, 'publisher');
  executable(
    publisher,
    `const fs=require('node:fs'); const a=process.argv.slice(2); const p=${JSON.stringify(factsPath)}; const f=JSON.parse(fs.readFileSync(p)); const transient=${JSON.stringify(join(dir, 'transient-facts'))}; if(a.includes('--check')) {fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({candidateGate:a})+'\\n'); if(${JSON.stringify(realGates)}) {const r=require('node:child_process').spawnSync(process.execPath,[${JSON.stringify(cli)},'publish',...a],{encoding:'utf8'});fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({policyStatus:r.status,policyOutput:r.stdout})+'\\n');process.stdout.write(r.stdout||'');process.stderr.write(r.stderr||'');process.exit(r.status??1)} const rejected=fs.existsSync(${JSON.stringify(join(dir, 'policy-fail'))}); console.log(JSON.stringify({allowed:!rejected,reasons:rejected?[{code:'secret',detail:'fixture refusal'}]:[]})); process.exit(0)} if(a.includes('--dry-run')) {if(f.publishedReleaseId==='rel_1'&&fs.existsSync(transient)){fs.unlinkSync(transient);process.exit(1)} console.log(JSON.stringify(f)); process.exit(0)} fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({publish:a})+'\\n'); const sha=a[a.indexOf('--sha')+1]; if(fs.existsSync(${JSON.stringify(join(dir, 'pending'))})) {console.log(JSON.stringify({state:'done',gameId:f.gameId,sha,buildId:'build_1',artifactSha256:'e'.repeat(64),publishResult:'pending'})); process.exit(1)} Object.assign(f,{servingBuildSha:sha,publishedReleaseId:'rel_1',servingBuildId:'build_1'}); fs.writeFileSync(p,JSON.stringify(f)); const noisy=fs.existsSync(${JSON.stringify(join(dir, 'noisy'))}); if(noisy) console.error('attention: {"error":"review post failed"}'); console.log(JSON.stringify({state:'done',gameId:f.gameId,sha,buildId:'build_1',artifactSha256:'e'.repeat(64),...(noisy?{prototypeReview:{state:'failed'}}:{})}));`,
  );
  const gm = join(bin, 'gm');
  executable(
    gm,
    `const fs=require('node:fs'); const a=process.argv.slice(2); const out=a[a.indexOf('--out')+1]; const generation=process.env.OGM_QA_ROOT+'/game-health-results/generation.json'; if(fs.existsSync(${JSON.stringify(join(dir, 'drift-health'))})) {const g=JSON.parse(fs.readFileSync(generation));g.generation='dddddddd-dddd-4ddd-8ddd-dddddddddddd';fs.writeFileSync(generation,JSON.stringify(g))} fs.writeFileSync(out+'/play-check.json',JSON.stringify({gameId:a[2],buildId:fs.existsSync(${JSON.stringify(join(dir, 'wrong-build'))})?'build_other':a[3],verdict:'pass'}));`,
  );
  const health = join(bin, 'health');
  executable(
    health,
    `const fs=require('node:fs'); const code=${JSON.stringify(join(dir, 'health-exit'))}; fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({health:process.argv.slice(2)})+'\\n'); if(fs.existsSync(code)) process.exit(Number(fs.readFileSync(code,'utf8')));`,
  );
  const gameHealth = join(bin, 'game-health');
  executable(
    gameHealth,
    `const fs=require('node:fs'); (async()=>{ fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({gameHealth:process.argv.slice(2)})+'\\n'); if(!fs.existsSync(${JSON.stringify(join(dir, 'health-skipped'))})) { const {HealthState}=await import(${JSON.stringify(stateModule)}); const state=new HealthState(${JSON.stringify(identity)}); const now=Date.now; if(fs.existsSync(${JSON.stringify(join(dir, 'stale-health'))})) Date.now=()=>now()-60000; if(fs.existsSync(${JSON.stringify(join(dir, 'health-time'))})) Date.now=()=>Number(fs.readFileSync(${JSON.stringify(join(dir, 'health-time'))},'utf8')); for(const device of ['iphone','android']) state.save({game:'g_lantern',build:'build_1',release:'rel_1',role:'player',device},{status:'passed',sessionHash:'d'.repeat(64)}); Date.now=now; console.log(fs.existsSync(${JSON.stringify(join(dir, 'cached-health'))}) ? 'lantern player/iphone: using previous passed result\\nlantern player/android: using previous passed result' : 'lantern player/iphone: ok (fixture)\\nlantern player/android: ok (fixture)'); } if(fs.existsSync(${JSON.stringify(join(dir, 'health-no-access'))})) process.exit(3); console.log('exit=0 qa-game-health'); })().catch(error=>{console.error(error);process.exit(1)});`,
  );
  return { publisher, gm, health, gameHealth };
}

function writeRealGame(source, blob, overlay) {
  json(join(source, 'assets.lock.json'), { version: 1, minor: 0, family: 'any', pov: 'iso', assets: [] });
  json(join(source, 'package.json'), {
    name: 'lantern',
    version: '1.0.0',
    packageManager: 'pnpm@10.33.0',
    scripts: Object.fromEntries(['typecheck', 'lint', 'build', 'test'].map((name) => [name, `node gate.cjs ${name}`])),
  });
  writeFileSync(
    join(source, 'pnpm-lock.yaml'),
    "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n",
  );
  writeFileSync(
    join(source, 'index.html'),
    '<!doctype html><html><head><link rel="stylesheet" href="./game.css"></head><body><div></div><script src="./game.js"></script></body></html>',
  );
  writeFileSync(join(source, 'game.css'), 'body{margin:0;background:#132}div{width:60vw;height:60vh;background:#e90}');
  writeFileSync(join(source, 'game.js'), 'window.__ready = true;');
  const inputCheck = blob
    ? `const path=require('node:path'); assert.equal(process.env.OGM_ASSETS_ROOT,process.env.OGM_PUBLISH_STAGED_ASSETS); assert.equal(process.env.OGM_BLOB_ROOT,path.join(process.env.OGM_ASSETS_ROOT,'blob-store')); assert.equal(fs.readFileSync(path.join(process.env.OGM_BLOB_ROOT,'blobs/sha256',${JSON.stringify(blobHash)}),'utf8'),${JSON.stringify(blobBytes)}); assert(fs.existsSync(process.env.GM_ASSET_CACHE_DIR));`
    : '';
  const root = overlay ? '../' : '';
  const pinnedUpstream = overlay ? "assert.equal(fs.readFileSync('../game/main.lua','utf8'),'return {}\\n');" : '';
  writeFileSync(
    join(source, 'gate.cjs'),
    `const fs=require('node:fs'); const assert=require('node:assert/strict'); const step=process.argv[2]; ${pinnedUpstream} assert.equal(fs.readFileSync('${root}source.txt','utf8'),'candidate\\n'); assert.equal(fs.readFileSync('${root}base-only.txt','utf8'),'base update\\n'); assert.equal(process.env.NODE_ENV,'production'); ${inputCheck} if(step==='build'){assert(process.argv.includes('--base=./'));assert(process.argv.includes('--mode=published'));fs.mkdirSync('dist');for(const f of ['index.html','game.css','game.js'])fs.copyFileSync(f,'dist/'+f)} if(step==='test')assert(fs.readFileSync('dist/game.js','utf8').includes('__ready'));`,
  );
}

function setupRepo({
  dir,
  source,
  bare,
  checkout,
  git,
  manager,
  testScript,
  realGates,
  unsafe,
  home,
  blobs,
  blob,
  overlay,
  changedUpstream,
}) {
  git(source, 'init', '-q', '-b', 'main');
  writeFileSync(join(source, '.gitignore'), 'node_modules/\ndist/\ngenerated/\n.gm/\nsneaky.txt\n');
  if (overlay) {
    // The fork keeps its own package and workspace at the root. Neither belongs to the game's package.
    json(join(source, 'package.json'), { name: 'original', private: true });
    writeFileSync(join(source, 'pnpm-workspace.yaml'), 'packages:\n  - ogm\n');
    mkdirSync(join(source, 'game'));
    writeFileSync(join(source, 'game/main.lua'), 'return {}\n');
    mkdirSync(join(source, 'ogm'));
    writeFileSync(join(source, 'ogm/gm.manifest.json'), '{}');
    writeRealGame(join(source, 'ogm'), blob, true);
  } else if (realGates) writeRealGame(source, blob, false);
  else
    writeFileSync(
      join(source, 'package.json'),
      JSON.stringify({
        name: 'lantern',
        scripts: {
          typecheck: 'true',
          lint: 'true',
          test: testScript,
          build: 'true',
          ...(manager === 'npm' && testScript === 'gm test' ? { 'ogm:test-build': 'true' } : {}),
        },
      }),
    );
  if (blob) writeBlobFixture(source, blobs, home, blob === 'granted');
  writeFileSync(join(source, 'source.txt'), 'base\n');
  if (manager === 'npm') {
    writeFileSync(join(source, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
    writeFileSync(join(source, 'package-lock.json'), '{}');
  }
  git(source, 'add', '.');
  git(source, 'commit', '-qm', 'base');
  git(source, 'switch', '-qc', 'feature');
  writeFileSync(join(source, 'source.txt'), 'candidate\n');
  if (changedUpstream) writeFileSync(join(source, 'game/main.lua'), 'return { changed = true }\n');
  if (unsafe) writeFileSync(join(source, 'unsafe.txt'), `ghp_${'x'.repeat(30)}\n`);
  git(source, 'add', '.');
  git(source, 'commit', '-qm', 'candidate');
  const head = git(source, 'rev-parse', 'HEAD');
  git(source, 'switch', '-q', 'main');
  writeFileSync(join(source, 'base-only.txt'), 'base update\n');
  git(source, 'add', 'base-only.txt');
  git(source, 'commit', '-qm', 'advance base');
  const base = git(source, 'rev-parse', 'HEAD');
  git(dir, 'clone', '--bare', source, bare);
  git(bare, 'update-ref', 'refs/pull/12/head', head);
  git(dir, 'clone', '-b', 'main', bare, checkout);
  git(checkout, 'remote', 'set-url', 'origin', 'https://github.com/example/lantern.git');
  return { head, base };
}

function fixtureActions({
  dir,
  checkout,
  source,
  bare,
  base,
  head,
  meta,
  env,
  git,
  pr,
  publisher,
  gm,
  health,
  gameHealth,
  executor,
  calls,
}) {
  const args = [
    '--slug',
    'lantern',
    '--repo',
    'example/lantern',
    '--checkout',
    checkout,
    '--port',
    '4210',
    '--pr',
    '12',
    '--publisher',
    publisher,
    '--gm',
    gm,
    '--health',
    health,
    '--game-health',
    gameHealth,
    '--executor',
    executor,
  ];
  const invoke = (phase, extra = []) =>
    execFileSync(process.execPath, [script, phase, ...args, ...extra], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const merge = (changeTree = false) => {
    git(source, 'switch', '-q', 'main');
    git(source, 'merge', '--no-ff', '--no-edit', 'feature');
    if (changeTree) {
      writeFileSync(join(source, 'extra.txt'), 'not tested\n');
      git(source, 'add', 'extra.txt');
      git(source, 'commit', '--amend', '--no-edit');
    }
    const sha = git(source, 'rev-parse', 'HEAD');
    git(source, 'push', bare, 'main');
    json(meta, { ...pr, state: 'MERGED', baseRefOid: sha, mergeCommit: { oid: sha } });
    return sha;
  };
  const callsRead = () => {
    try {
      return readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
    } catch {
      return [];
    }
  };
  return { invoke, merge, callsRead };
}

function createHostRegistry(data, unrelated) {
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'));
  db.exec('create table game_daemons (checkout_path text not null)');
  db.exec(
    'create table games (id text, slug text, github_path text, github_owner text, github_repo text, repo_visibility text, visibility text)',
  );
  db.exec("insert into games values ('g_lantern', 'lantern', '', 'example', 'lantern', 'private', 'listed')");
  db.exec('create table user (name text, email text)');
  db.exec('create table allowed_users (email text, added_by text)');
  db.exec('create table qa_users (email text)');
  db.prepare('insert into game_daemons values (?)').run(unrelated);
  db.close();
  writeFileSync(join(data, 'blocklist.txt'), '');
}

function makeDirectories() {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-standalone-proof-'));
  // The extensionless Node tool stubs use CommonJS even when TMPDIR is inside an ES module workspace.
  writeFileSync(join(dir, 'package.json'), '{"type":"commonjs"}');
  const home = join(dir, 'home');
  const bin = join(dir, 'bin');
  const source = join(dir, 'source');
  const bare = join(dir, 'remote.git');
  const checkout = join(dir, 'checkout');
  const executor = join(dir, 'executor');
  const assets = join(dir, 'private-assets');
  const alias = join(dir, 'asset-alias');
  const blobs = join(dir, 'private-blobs');
  const unrelated = join(dir, 'another-game');
  const data = join(dir, 'data');
  for (const path of [home, bin, source, executor, assets, blobs, unrelated, data]) mkdirSync(path, { mode: 0o700 });
  createHostRegistry(data, unrelated);
  symlinkSync(assets, alias);
  return { dir, home, bin, source, bare, checkout, executor, assets, alias, blobs, unrelated, data };
}

function fixtureEnvironment({ dir, home, bin, alias, blobs, data }) {
  const envDir = join(home, '.config/ogm/env');
  const repoHash = createHash('sha256').update('example/lantern').digest('hex');
  mkdirSync(envDir, { recursive: true, mode: 0o700 });
  mkdirSync(join(home, '.config/ogm/pnpm-ci-store', repoHash, 'lantern'), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, '.config/ogm/npm-cache', repoHash, 'lantern'), { recursive: true, mode: 0o700 });
  writeFileSync(join(envDir, 'api.env'), `OGM_ASSETS_ROOT=${alias}\nOGM_BLOB_ROOT=${blobs}\nOGM_DATA_DIR=${data}\n`);
  writeFileSync(join(envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${data}\n`);
  const env = {
    ...process.env,
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
    GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    OG_PUBLISH_HEAVY_SCOPE: '1',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/fixture',
    OGM_ENV_DIR: envDir,
    OGM_DATA_DIR: data,
    OGM_QA_ROOT: join(home, '.local/state/ogm/qa'),
    OGM_QA_HEALTH_IDENTITY_CMD: join(bin, 'health-identity'),
  };
  delete env.GIT_CONFIG;
  delete env.OGM_ASSETS_ROOT;
  delete env.OGM_BLOB_ROOT;
  return env;
}

export function fixture({
  manager = 'pnpm',
  testScript = 'true',
  realGates = false,
  unsafe = false,
  blob,
  overlay = false,
  changedUpstream = false,
} = {}) {
  const { dir, home, bin, source, bare, checkout, executor, assets, alias, blobs, unrelated, data } = makeDirectories();
  const env = fixtureEnvironment({ dir, home, bin, alias, blobs, data });
  const git = (cwd, ...args) =>
    execFileSync(realGit, ['-C', cwd, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const { head, base } = setupRepo({
    dir,
    source,
    bare,
    checkout,
    git,
    manager,
    testScript,
    realGates,
    unsafe,
    home,
    blobs,
    blob,
    overlay,
    changedUpstream,
  });
  const meta = join(dir, 'pr.json');
  const factsPath = join(dir, 'facts.json');
  const calls = join(dir, 'calls');
  const pr = {
    number: 12,
    state: 'OPEN',
    isDraft: false,
    baseRefName: 'main',
    baseRefOid: base,
    headRefOid: head,
    isCrossRepository: false,
    headRepository: { name: 'lantern' },
    headRepositoryOwner: { login: 'example' },
  };
  json(meta, pr);
  json(factsPath, {
    publishBindingVersion: 1,
    slug: 'lantern',
    gameId: 'g_lantern',
    listed: true,
    releaseState: 'released',
    repoPath: '',
    repoVisibility: 'private',
    instanceAudience: 'public',
    checkout,
    daemonPort: 4210,
    repo: { owner: 'example', name: 'lantern' },
    publishedBuildSha: base,
    servingBuildSha: base,
    publishedReleaseId: 'rel_old',
    servingBuildId: 'build_old',
  });
  const { publisher, gm, health, gameHealth } = installTools({
    dir,
    bin,
    bare,
    meta,
    factsPath,
    calls,
    assets,
    blobs,
    unrelated,
    data,
    realGates,
  });
  const actions = fixtureActions({
    dir,
    checkout,
    source,
    bare,
    base,
    head,
    meta,
    env,
    git,
    pr,
    publisher,
    gm,
    health,
    gameHealth,
    executor,
    calls,
  });
  return { dir, checkout, source, bare, base, head, meta, factsPath, env, git, ...actions };
}
