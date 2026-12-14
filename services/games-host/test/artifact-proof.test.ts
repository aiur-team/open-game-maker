import { afterEach, expect, it, vi } from 'vitest';
import { createArtifactProof, createArtifactProofVerifier } from '../src/artifact-proof.js';

afterEach(() => vi.useRealTimers());

it('binds each proof to one method and path and rejects replay or expiry', () => {
  vi.useFakeTimers();
  const secret = 'proof-secret-for-tests';
  const verify = createArtifactProofVerifier(secret);
  const proof = createArtifactProof(secret, 'GET', '/h/game/build/index.html?frameObserver=2');
  expect(verify(proof, 'HEAD', '/h/game/build/index.html?frameObserver=2')).toBe(false);
  expect(verify(proof, 'GET', '/h/game/build/index.html')).toBe(false);
  expect(verify(proof, 'GET', '/h/game/build/index.html?frameObserver=2')).toBe(true);
  expect(verify(proof, 'GET', '/h/game/build/index.html?frameObserver=2')).toBe(false);
  const expired = createArtifactProof(secret, 'GET', '/h/game/build/file');
  vi.advanceTimersByTime(30_001);
  expect(verify(expired, 'GET', '/h/game/build/file')).toBe(false);
});

it('handles a burst of distinct proofs without shared authorization calls', () => {
  const secret = 'proof-secret-for-tests';
  const verify = createArtifactProofVerifier(secret);
  const proofs = Array.from({ length: 500 }, (_, index) => {
    const path = `/h/game/build/assets/${index}.bin`;
    return { path, proof: createArtifactProof(secret, 'GET', path) };
  });
  expect(proofs.every(({ path, proof }) => verify(proof, 'GET', path))).toBe(true);
});
