import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { BYTE_ROUTES, checkRedirects, renderRedirects } from '../../tools/redirects.mjs';

const publicFile = (name: string) => readFileSync(resolve(process.cwd(), 'public', name), 'utf8');

describe('Netlify static configuration', () => {
  // #3305: Netlify proxies only /api and /auth, same-site, and refuses every asset-byte route before that proxy.
  it('proxies only /api and /auth and refuses every byte route ahead of them', () => {
    const rules = renderRedirects(
      'https://app.example.test',
      ['https://alias.example.test'],
      'https://api.example.test:8443',
    );
    expect(rules).toBe(
      'https://ogm2000.netlify.app/*  https://app.example.test/:splat  301!\n' +
        'https://alias.example.test/*  https://app.example.test/:splat  301!\n' +
        '/api/v1/artifacts/bytes/*  /404  404!\n' +
        '/api/v1/artifacts/live-bytes/*  /404  404!\n' +
        '/api/v1/artifacts/preview-bytes/*  /404  404!\n' +
        '/api/v1/artifacts/media/*  /404  404!\n' +
        '/api/v1/artifacts/blob/*  /404  404!\n' +
        '/blobs/*  /404  404!\n' +
        '/api/*  https://api.example.test:8443/api/:splat  200\n' +
        '/auth/*  https://api.example.test:8443/auth/:splat  200\n' +
        '/*  /index.html  200\n',
    );
    expect(checkRedirects(rules)).toBe(rules);
  });

  it('refuses a _redirects file that would carry asset bytes or other paths through Netlify', () => {
    const api = 'https://api.example.test:8443';
    for (const [rules, error] of [
      // The 12-14 build: blobs proxied straight to the API.
      [`/blobs/sha256/*  ${api}/blobs/sha256/:splat  200\n/*  /index.html  200\n`, /proxies \/blobs\/sha256/],
      [`/api/*  ${api}/api/:splat  200\n/*  /index.html  200\n`, /must refuse \/api\/v1\/artifacts\/bytes/],
      [`/g/*  ${api}/api/v1/web-shell/g/:splat  200!\n`, /proxies \/g\/\*/],
      [
        `/api/v1/artifacts/media/*  /404  404\n${BYTE_ROUTES.filter((r) => !r.includes('media'))
          .map((r) => `${r}  /404  404!`)
          .join('\n')}\n`,
        /must refuse \/api\/v1\/artifacts\/media/,
      ],
    ] as const)
      expect(() => checkRedirects(rules)).toThrow(error);
  });

  it('publishes the app domain, not the marketing site at the bare domain, as the canonical and Open Graph URL', () => {
    const index = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');

    expect(index).toContain('<link rel="canonical" href="https://weaver.makeopen.games/" />');
    expect(index).toContain('<meta property="og:url" content="https://weaver.makeopen.games/" />');
  });

  // The host is a deploy-time value (#317): the repo keeps no _redirects of its own.
  it('writes _redirects only into the deploy payload', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');

    expect(existsSync(resolve(process.cwd(), 'public/_redirects'))).toBe(false);
    expect(deploy).toContain('REDIRECTS="$(node "$ROOT/apps/web/tools/redirects.mjs")"');
    expect(deploy).toContain(`printf '%s\\n' "$REDIRECTS"`);
    expect(deploy).toContain('>"$DEPLOY_DIR/_redirects"');
  });

  it('pins cache policy for the worker, town, and built assets', () => {
    const headers = publicFile('_headers');

    expect(headers).toContain('/sw.js\n  Cache-Control: no-cache');
    expect(headers).toContain('/town/*\n  Cache-Control: no-cache');
    expect(headers).toContain('/assets/*\n  Cache-Control: public, max-age=31536000, immutable');
  });

  it('limits public Wasm isolation headers to the threaded static document', () => {
    const headers = publicFile('_headers');
    for (const path of ['/_threaded', '/_threaded/*']) {
      expect(headers).toContain(
        `${path}\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: require-corp\n`,
      );
    }
    expect(headers.match(/Cross-Origin-Embedder-Policy/gu)).toHaveLength(2);
  });

  it('keeps load evidence outside the temporary deploy payload', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');

    expect(deploy).toContain('record_dir="$(mktemp -d)"');
    expect(deploy).not.toContain('record_dir="$DEPLOY_DIR');
    expect(deploy).not.toContain('>"$DEPLOY_DIR/preview.log"');
  });

  it('selects the web project without a Netlify monorepo prompt', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');

    expect(deploy).toContain('netlify deploy --prod --no-build --filter @ogm/web --dir "$DEPLOY_DIR"');
  });

  it('stages the prototype and stamps both service workers before previewing the payload', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');

    const buildPrototype = deploy.indexOf('prototypes/studio-v0/tools/build.sh');
    const stagePrototype = deploy.indexOf('tools/stage-prototype.mjs');
    expect(buildPrototype).toBeGreaterThan(-1);
    expect(stagePrototype).toBeGreaterThan(buildPrototype);
    expect(deploy).toContain('tools/stage-prototype.mjs');
    expect(deploy).toContain('"$DEPLOY_DIR/proto"');
    expect(deploy).toContain('"$DEPLOY_DIR/proto/sw.js"');
  });

  // The prototype builds in the background beside the web build (#1264); both read the title assets, and staging
  // must wait for the prototype to finish.
  it('rebuilds ignored title assets before the web and prototype payloads', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');

    const titleBuild = deploy.indexOf('"$TC/tools/build.sh"');
    const titleSounds = deploy.indexOf('"$TC/tools/sounds.sh"');
    const prototypeBuild = deploy.indexOf('prototypes/studio-v0/tools/build.sh');
    const publicTown = deploy.indexOf('bash "$ROOT/apps/web/tools/town.sh"');
    const webBuild = deploy.indexOf('exec vite build');
    const prototypeWait = deploy.indexOf('wait "$PROTO_PID" ||');
    const stage = deploy.indexOf('tools/stage-prototype.mjs');

    expect(titleBuild).toBeGreaterThan(-1);
    expect(titleSounds).toBeGreaterThan(titleBuild);
    expect(prototypeBuild).toBeGreaterThan(titleSounds);
    expect(publicTown).toBeGreaterThan(titleSounds);
    expect(webBuild).toBeGreaterThan(publicTown);
    expect(prototypeWait).toBeGreaterThan(webBuild);
    expect(stage).toBeGreaterThan(prototypeWait);
    expect(deploy).toContain('OGM_INSTANCE_ALL_ASSETS');
    expect(deploy).toContain('bash "$ROOT/apps/web/tools/town.sh" "${ASSET_FILTER_ARGS[@]}"');
    expect(deploy).toContain('"$DEPLOY_DIR/proto" "${ASSET_FILTER_ARGS[@]}"');
    expect(deploy).toContain('[[ "$INSTANCE_ALL_ASSETS" == 0 && -d "$DEPLOY_DIR/art/packs" ]]');
    expect(deploy).toContain("-name 'synty-*' -delete");
  });

  it('checks every ignored deploy input before building', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');

    for (const input of [
      'assets-local',
      'scripts/audio/.venv',
      'prototypes/ui-v0/site/assets',
      'prototypes/studio-v0/town',
      'prototypes/studio-v0/demo',
      'apps/web/title-town/models/bake',
      'apps/web/title-town/models/sprites',
      'apps/web/title-town/models/variants',
      'apps/web/title-town/models/candidates',
      'apps/web/title-town/models/mdungeon',
    ]) {
      expect(deploy).toContain(`require_directory "$ROOT/${input}"`);
    }
  });

  // A dry run is the gate before an upload; a real deploy checks the live payload afterwards and asks for attention.
  it('fails the load check when town-ready never arrives', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');

    expect(deploy).toContain(`grep ' msg town-ready$' "$load_log"`);
    expect(deploy).toContain('if [[ -z "$town_ready" ]]; then');
    expect(deploy).toContain('deploy: load check failed; refusing to deploy');
    expect(deploy).toContain("report_attention 'the load check on the uploaded payload failed");
  });

  // An app domain the games host would not frame showed Try again in every game on an iPhone (#1297).
  it('frames a game on every app domain in WebKit after the upload', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');

    const upload = deploy.indexOf('timed upload netlify deploy');
    const frames = deploy.indexOf(
      'timed frame-check env OGM_QA_ATTENTION= "$ROOT/ops/bin/ogm-qa-game-play" --frames-only --repo "$ROOT"; then',
    );
    expect(upload).toBeGreaterThan(-1);
    expect(frames).toBeGreaterThan(upload);
    expect(deploy.slice(frames)).toContain("report_attention 'the frame check on the app domains failed");
  });

  it('runs real game health after the upload', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');
    expect(deploy.indexOf('timed game-health "$ROOT/ops/bin/ogm-qa-game-health"')).toBeGreaterThan(
      deploy.indexOf('timed upload netlify deploy'),
    );
    expect(deploy).toContain("report_attention 'P0 game health check failed after web deploy");
  });

  it('gives the load check a configurable 240-second readiness window', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');

    expect(deploy).toContain('"$record_dir" http://127.0.0.1:43171/ "${OGM_DEPLOY_LOAD_SECONDS:-240}"');
  });

  it('bundles the copied timeline in the public town payload', () => {
    const publicTown = readFileSync(resolve(process.cwd(), 'tools/town.sh'), 'utf8');

    expect(publicTown).toContain('"$TC/timeline.js"');
    expect(publicTown).toMatch(/\{city,rampage,earthbound,fx,timeline\}\.js/);
  });

  it('keeps the music fallback when the licensed title tracks are unavailable', () => {
    const publicTown = readFileSync(resolve(process.cwd(), 'tools/town.sh'), 'utf8');

    expect(publicTown).toContain('[[ -f "$CAMELOT" && -f "$UNDERGROUND" ]]');
    expect(publicTown).toContain('rm -f "$A/music/camelot.mp3" "$A/music/underground.mp3"');
    expect(publicTown).toContain('town: licensed music unavailable; using built-in fallbacks');
  });

  it('falls back to the title source timeline for the frozen prototype build', () => {
    const town = mkdtempSync(join(tmpdir(), 'ogm-title-town-'));
    writeFileSync(
      join(town, 'city.js'),
      "import { loopedSceneTime } from './timeline.js'; console.log(loopedSceneTime(1, 2, 3));\n",
    );

    try {
      const build = spawnSync(process.execPath, [resolve(process.cwd(), 'title-town/tools/bundle.mjs'), town], {
        encoding: 'utf8',
      });
      expect([build.status, build.stderr]).toEqual([0, '']);

      const run = spawnSync(process.execPath, [join(town, 'city.bundle.js')], { encoding: 'utf8' });
      expect([run.status, run.stdout, run.stderr]).toEqual([0, '1\n', '']);
    } finally {
      rmSync(town, { recursive: true, force: true });
    }
  });

  it('preserves host-only title inputs when rebuilding the vendored models', () => {
    const titleBuild = readFileSync(resolve(process.cwd(), 'title-town/tools/build.sh'), 'utf8');

    expect(titleBuild).not.toContain('rm -rf "$HERE/vendor" "$HERE/models"');
    expect(titleBuild).toContain(
      '"$HERE/models/"{city,cars,roads,suburb,train,industrial,castle,minidungeon,monsters,fx}',
    );
  });
});
