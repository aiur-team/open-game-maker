import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

// #3644: the Worker proxies by itself, so its build carries page rules, never Netlify's proxy rules.
it('stages the Cloudflare build with the public asset origin and the page rules of its Worker', () => {
  const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');

  expect(deploy).toContain(
    'if [[ -z "$STAGE_DIR" || "$WORKER" == true ]]; then\n  ASSET_ORIGIN="$(node "$ROOT/apps/web/tools/games-origin.mjs" --asset-origin)"\nfi',
  );
  expect(deploy).toContain('if [[ -z "$STAGE_DIR" ]]; then\n  REDIRECTS=');
  // Published games come from the games Worker only in this build, and only once web.env names it.
  expect(deploy).toContain('if [[ "$WORKER" == true ]]; then\n  GAMES_CDN_ORIGIN=');
  expect(deploy).toContain('VITE_GAMES_CDN_ORIGIN="$GAMES_CDN_ORIGIN"');
  expect(deploy).toContain('cp "$ROOT/services/app-worker/_redirects" "$DEPLOY_DIR/_redirects"');
  // HSTS is for the public host only; the preview serves public/_headers as it is.
  expect(deploy).toContain('/r $ROOT/services/app-worker/_headers" "$DEPLOY_DIR/_headers"');
  expect(readFileSync(resolve(process.cwd(), 'public/_headers'), 'utf8')).not.toContain('Strict-Transport-Security');
});
