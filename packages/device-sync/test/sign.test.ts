import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';

import { chainHash } from '../src/hash.js';
import { nobleSigner, signRecord, verifyEd25519, verifyRecord } from '../src/sign.js';

// Public RFC 8032 §7.1 vectors. These seeds are used only as reproducible test inputs.
const RFC8032 = [
  {
    seed: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
    publicKey: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    message: '',
    signature:
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155' +
      '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
  },
  {
    seed: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
    publicKey: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
    message: '72',
    signature:
      '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da' +
      '085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
  },
];

it.each(RFC8032)('matches the public Ed25519 vector for $publicKey', (vector) => {
  const signer = nobleSigner(Buffer.from(vector.seed, 'hex'));
  const message = Buffer.from(vector.message, 'hex');
  const signature = signer.sign(message);
  expect(Buffer.from(signer.publicKey).toString('hex')).toBe(vector.publicKey);
  expect(Buffer.from(signature).toString('hex')).toBe(vector.signature);
  expect(verifyEd25519(signature, message, signer.publicKey)).toBe(true);
  expect(verifyEd25519(signature.subarray(1), message, signer.publicKey)).toBe(false);
});

it('signs the canonical payload and chains over the signature as well', () => {
  const signer = nobleSigner(Buffer.from(RFC8032[0]!.seed, 'hex'));
  const score = signRecord({ value: 42, seq: 1, sig: 'overwritten' }, signer);
  expect(verifyRecord({ sig: score.sig, seq: 1, value: 42 }, signer.publicKey)).toBe(true);
  expect(verifyRecord({ ...score, value: 43 }, signer.publicKey)).toBe(false);
  expect(verifyRecord({ ...score, sig: `${score.sig}=` }, signer.publicKey)).toBe(false);
  expect(chainHash(score)).toBe(
    createHash('sha256').update(`{"seq":1,"sig":"${score.sig}","value":42}`).digest('base64url'),
  );
});
