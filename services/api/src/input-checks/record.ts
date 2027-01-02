/**
 * The proof that one build starts and plays with touch, mouse, keyboard and controller (#4531). The API runs the check
 * itself and signs what it found with a key only it holds, so a record that was written, changed or moved to another
 * build by anything else counts as none.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { manifestText, type PlanEntry } from '@ogm/asset-cdn';
import { buildDir } from '@ogm/games-host/layout';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';

const Result = z.object({
  id: z.string().max(40),
  verdict: z.enum(['pass', 'fail', 'inconclusive']),
  reason: z.string().max(400),
});
const Proof = z.strictObject({
  /**
   * `check`: the API played it. `before`: people could play it before this check existed. `override`: the owner let it
   * go out without a pass. `parts`: what passed in a check that is not done; it never lets a build go out.
   */
  kind: z.enum(['check', 'before', 'override', 'parts']),
  gameId: z.string().max(200),
  buildId: z.string().max(200),
  /** The build's own files, so that a record says nothing about other files under the same id. */
  files: z.string().max(64),
  at: z.string().max(40),
  version: z.number().int().positive().optional(),
  passed: z.boolean(),
  results: z.array(Result).max(16).optional(),
  by: z.string().max(200).optional(),
  name: z.string().max(120).optional(),
  reason: z.string().max(400).optional(),
});
export type InputProof = z.infer<typeof Proof>;
export const SignedInputProof = z.strictObject({ body: z.string().max(16_000), signature: z.string().max(200) });
export type SignedInputProof = z.infer<typeof SignedInputProof>;

const keys = new Map<string, KeyObject>();
/** For a test that starts the API again. */
export const forgetKeys = (): void => keys.clear();

/** The studio's key, made on first use and readable by the API's user only. */
function privateKey(deps: AppDeps): KeyObject | undefined {
  const file = deps.config.inputCheckKeyFile;
  if (!file) return undefined;
  const known = keys.get(file);
  if (known) return known;
  let pem: string;
  try {
    pem = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    /* A new key would make every record so far worthless, and nobody would know why all releases stop. */
    if (deps.sqlite.prepare("SELECT 1 FROM app_meta WHERE key = 'input-check:since'").get())
      throw new Error(`the input check's key is gone: put ${file} back`, { cause: error });
    pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, pem, { mode: 0o600, flag: 'wx' });
  }
  const key = createPrivateKey(pem);
  keys.set(file, key);
  return key;
}

/** The public half in one line, for the server that takes this studio's versions (`OGM_INPUT_CHECK_PUBLIC_KEY`). */
export function inputCheckPublicKey(deps: AppDeps): string | undefined {
  const key = privateKey(deps);
  return key && createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
}

export function signProof(deps: AppDeps, proof: InputProof): SignedInputProof {
  const key = privateKey(deps);
  if (!key) throw new Error('input_check_not_configured');
  const body = JSON.stringify(Proof.parse(proof));
  return { body, signature: sign(null, Buffer.from(body), key).toString('base64') };
}

function open(signed: unknown, key: KeyObject): InputProof | undefined {
  const outer = SignedInputProof.safeParse(signed);
  if (!outer.success) return undefined;
  const { body, signature } = outer.data;
  if (!verify(null, Buffer.from(body), key, Buffer.from(signature, 'base64'))) return undefined;
  const proof = Proof.safeParse(JSON.parse(body));
  return proof.success ? proof.data : undefined;
}

/** A proof this studio signed, or undefined for anything else. */
export function readProof(deps: AppDeps, signed: unknown): InputProof | undefined {
  try {
    const key = privateKey(deps);
    return key && open(signed, createPublicKey(key));
  } catch {
    // Without its key nothing counts as proof; `startInputChecks` says so to the operator.
    return undefined;
  }
}

/** Production: a proof of the studio whose public key it was given. */
export function readStudioProof(publicKey: string, signed: unknown): InputProof | undefined {
  return open(signed, createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' }));
}

/**
 * One hash for a build's code and data files, from its CDN manifest. Its pictures and sounds are named by their content
 * (`a/<hash>`), so the code covers those; cards the API draws later join them and must not change this.
 */
export function filesHash(manifest: string): string {
  const { entries } = JSON.parse(manifest) as { entries: { path: string; sha256: string }[] };
  const own = entries.filter(({ path }) => !/^\/?a\//u.test(path)).map(({ path, sha256 }) => [path, sha256]);
  return createHash('sha256').update(JSON.stringify(own)).digest('hex');
}

/** The same for a build on this host; empty for one from before builds had a plan. */
export function buildFilesHash(deps: AppDeps, gameId: string, buildId: string): string {
  try {
    const plan = join(buildDir(deps.config.gamesRoot, gameId, buildId), 'assets', 'cache-plan.json');
    return filesHash(manifestText((JSON.parse(readFileSync(plan, 'utf8')) as { entries: PlanEntry[] }).entries));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}
