import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(resolve(process.cwd(), name), 'utf8');

describe('Netlify cache policy (#3003)', () => {
  // #3003: content-addressed bake files never revalidate; art is not versioned, so it gets a day and revalidates behind.
  it('serves the hashed town bake immutable, art for a day, and never ships source maps', () => {
    const headers = read('public/_headers');
    const deploy = read('tools/deploy.sh');
    const town = read('tools/town.sh');
    const vite = read('vite.config.ts');

    expect(headers).toContain('/town-bake/*\n  Cache-Control: public, max-age=31536000, immutable');
    expect(headers).toContain('/art/*\n  Cache-Control: public, max-age=86400, stale-while-revalidate=604800');
    expect(town).toContain('mkdir -p "$BAKE/$BAKE_HASH"');
    expect(town).toContain('/town-bake/$BAKE_HASH/');
    expect(deploy).toContain('"$ROOT/apps/web/public/town-bake"');
    expect(deploy).toContain('find "$DEPLOY_DIR" -type f -name \'*.map\' -delete');
    expect(vite).toContain("sourcemap: 'hidden'");
  });
});
