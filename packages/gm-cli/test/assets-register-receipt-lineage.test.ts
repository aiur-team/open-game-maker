import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { canonicalJson, type AssetsLock } from '@ogm/contracts';

import { SYNTY, WALL } from './assets-fixture.js';
import { gm } from './helpers.js';
import {
  COLORMAP,
  COLORMAP_PIN,
  entry,
  lockText,
  receipt,
  register,
  setup,
  sha,
  TORCH_PIN,
  writeReceipt,
} from './receipt-fixture.js';

const BADGE = 'art/ui/badge.png';
const BADGE_ID = 't3:g1/art/ui/badge';
const TOKEN_ID = 't3:g1/art/ui/token';

/* Register a recolour of the token whose source is the token's own lock entry. */
function badge(env: Record<string, string>, cwd: string, pin: string, ...extra: string[]) {
  writeFileSync(join(cwd, BADGE), 'badge-bytes');
  const file = writeReceipt(
    receipt({
      kind: 'derivative',
      ai_generated: false,
      prompt: { status: 'not-applicable' },
      output: { kind: 'ui', path: BADGE, sha256: sha('badge-bytes') },
      inputs: [{ role: 'contributing', id: TOKEN_ID, pin }],
    }),
  );
  return gm(['assets', 'register', BADGE, '--receipt', file, '--game', 'g1', ...extra], { cwd, env });
}

describe('gm assets register --receipt resolves game-lock lineage (#3214)', () => {
  // A second-generation edit must keep the first generation's licence and limits, not fall back to a fresh MIT.
  it('inherits from a verified game-lock input and refuses a wrong pin', async () => {
    const { cwd, env } = await setup();
    const recolour = receipt({
      kind: 'derivative',
      ai_generated: false,
      prompt: { status: 'not-applicable' },
      inputs: [{ role: 'contributing', id: WALL, pin: COLORMAP_PIN, member: COLORMAP }],
    });
    expect((await register(cwd, env, writeReceipt(recolour))).code).toBe(0);
    const before = lockText(cwd);
    const wrong = await badge(env, cwd, sha('other'));
    expect(wrong.code).toBe(2);
    expect(wrong.err.join('\n')).toContain('pin does not match');
    expect(lockText(cwd)).toBe(before);

    expect((await badge(env, cwd, sha('token-bytes'))).code).toBe(0);
    expect(entry(cwd, BADGE_ID)).toMatchObject({
      license: 'CC0-1.0',
      derived_from: [TOKEN_ID],
      provenance: { status: 'asserted', license_source: 'inherited' },
    });
  });

  it('keeps a child of an unresolved game-lock entry unresolved', async () => {
    const { cwd, env } = await setup();
    const unresolved = receipt({ lineage: 'unresolved' });
    expect((await register(cwd, env, writeReceipt(unresolved))).code).toBe(0);
    expect(entry(cwd)).toMatchObject({ license: 'NOASSERTION', provenance: { status: 'unresolved' } });
    expect((await badge(env, cwd, sha('token-bytes'))).code).toBe(0);
    expect(entry(cwd, BADGE_ID)?.provenance?.gaps).toContain(`${TOKEN_ID} has unresolved rights`);
  });

  // A derivative must name what it derives from; otherwise it would pass as a cleared MIT original.
  it('records a derivative without contributing inputs as unresolved', async () => {
    const { cwd, env } = await setup();
    expect((await register(cwd, env, writeReceipt(receipt({ kind: 'derivative' })))).code).toBe(0);
    expect(entry(cwd)).toMatchObject({ license: 'NOASSERTION', provenance: { status: 'unresolved' } });
  });

  // A revision that names its own id would leave a self-cycle that export and publish then refuse.
  it('refuses an input naming the output itself', async () => {
    const { cwd, env } = await setup();
    const self = receipt({ kind: 'derivative', inputs: [{ role: 'contributing', id: TOKEN_ID, pin: sha('x') }] });
    const before = lockText(cwd);
    const result = await register(cwd, env, writeReceipt(self));
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('cannot be an input to itself');
    expect(lockText(cwd)).toBe(before);
  });

  it('refuses a licence that conflicts with the inherited one', async () => {
    const { cwd, env } = await setup();
    const recolour = receipt({ kind: 'derivative', inputs: [{ role: 'contributing', id: SYNTY, pin: TORCH_PIN }] });
    const result = await register(cwd, env, writeReceipt(recolour), '--license', 'MIT');
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('conflicts with the inherited source licence');
  });
});

describe('gm assets register --receipt re-registration and lock limits (#3214)', () => {
  // The digest is what a later rights grant binds to, so a lock whose stored digest was edited must not be trusted.
  it('does not treat a forged digest as an already registered receipt', async () => {
    const { cwd, env } = await setup();
    const original = writeReceipt(receipt());
    expect((await register(cwd, env, original)).code).toBe(0);
    const lock = JSON.parse(lockText(cwd)) as AssetsLock;
    const changed = receipt({ ai_generated: false });
    const forged = lock.assets.find((asset) => asset.id === TOKEN_ID)!;
    forged.provenance!.digest = createHash('sha256').update(canonicalJson(changed)).digest('hex');
    writeFileSync(join(cwd, 'assets.lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
    const result = await register(cwd, env, writeReceipt(changed));
    expect(result.code).toBe(2);
    expect(result.out.join('\n')).not.toContain('already registered');
  });

  it('refuses changed options on a rerun whose bytes already moved to the blob store', async () => {
    const { cwd, env } = await setup();
    const file = writeReceipt(receipt());
    expect((await register(cwd, env, file)).code).toBe(0);
    const before = lockText(cwd);
    const result = await register(cwd, env, file, '--phase', 'lazy:ui');
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('already registered');
    expect(lockText(cwd)).toBe(before);
  });

  it('refuses an unresolved record in a public game before writing anything', async () => {
    const { cwd, env } = await setup();
    const path = join(cwd, 'assets.lock.json');
    writeFileSync(path, JSON.stringify({ ...(JSON.parse(lockText(cwd)) as AssetsLock), audience: 'public' }));
    const credits = readFileSync(join(cwd, 'CREDITS.md'), 'utf8');
    const before = lockText(cwd);
    const result = await register(cwd, env, writeReceipt(receipt({ lineage: 'unresolved' })));
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('audience public');
    expect(lockText(cwd)).toBe(before);
    expect(readFileSync(join(cwd, 'CREDITS.md'), 'utf8')).toBe(credits);
  });
});
