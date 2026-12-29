import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { pathRule } from '../../src/boundary/rules/path.js';
import { piiRule } from '../../src/boundary/rules/pii.js';
import type { BoundaryInput } from '../../src/boundary/types.js';

function boundaryInput(content: string, path = 'AGENTS.md'): BoundaryInput {
  return {
    mode: 'diff',
    actor: 'agent',
    visibility: 'private',
    draft: true,
    files: [{ path, status: 'added', bytes: content.length, sha256: '0'.repeat(64), binary: false, content }],
    lockfile: null,
    blocklist: new Set(),
    profileNames: [],
  };
}

function reasons(content: string, path?: string) {
  return piiRule(boundaryInput(content, path));
}

describe('email detection in asset paths', () => {
  it.each([
    'page@22f4a9c7bd192fec4eff27eef7870701.webm',
    'preview@22f4a9c7bd192fec4eff27eef7870701.PNG',
    'preview@22f4a9c7bd192fec4eff27eef7870701.mp4',
    'preview@capture.webm',
    'preview@capture.png',
    'sfx@session.mp3',
  ])('allows media filename %s in paths and references', (filename) => {
    expect(pathRule(boundaryInput('', `docs/${filename}`))).toEqual([]);
    expect(reasons(`Open [the capture](assets-local/review/${filename}).`)).toEqual([]);
  });

  it('allows a scaled image filename but still checks file names for personal information', () => {
    const scaled = boundaryInput('', 'assets/sprite@2x.png');
    expect(pathRule(scaled)).toEqual([]);
    expect(pathRule({ ...scaled, profileNames: ['sprite'] })).toHaveLength(1);
    expect(pathRule(boundaryInput('', 'notes/owner@example.com.png'))).toHaveLength(1);
  });

  it('checks real addresses in prose and explicit email links', () => {
    expect(reasons('Load sprite@2x.png and assets/poster@12x.webp.')).toEqual([]);
    expect(reasons('Contact <MAILTO:owner@2x.png>')).toHaveLength(1);
    expect(reasons('Contact owner@2x.example.co.uk or owner@2x.com.')).toHaveLength(1);
    expect(pathRule(boundaryInput('', 'docs/_owner@example.org.webm'))).toHaveLength(1);
    expect(reasons('Email owner@example.org.webm or view assets/capture@session.webm.')).toHaveLength(1);
    expect(reasons('Contact <mailto:owner@example.webm>')).toHaveLength(1);
  });

  it('allows scale-suffixed asset lock companions and still detects adjacent email addresses', () => {
    const lockPath = 'games/example/assets.lock.json';
    const content = [
      '{',
      '  "assets": [{"files": [{"path": "assets/sprite@2x.png"}, {"path": "assets/sprite@4x.png"}]}],',
      '  "note": "Use assets/sprite@2x.png. Contact owner@example.co.uk."',
      '}',
    ].join('\r\n');

    expect(reasons(content, lockPath)).toEqual([
      { code: 'pii', path: lockPath, detail: 'personal information (email address) at line 3' },
    ]);
  });
});

describe('email addresses at domains reserved for tests', () => {
  it.each([
    'peer@example.test',
    'peer@mail.example',
    'peer@example.invalid',
    'peer@example.com',
    'peer@example.net',
    'peer@example.org',
    'peer@mail.eu.example.com',
    'Peer@Example.TEST',
    'PEER@EXAMPLE.COM',
    'peer@example.com.',
    'mailto:peer@example.org',
    '"peer@example.test",',
    '<peer@example.test>',
  ])('allows %s', (address) => {
    expect(reasons(`Send to ${address}`)).toEqual([]);
    expect(reasons(address)).toEqual([]);
  });

  it.each([
    'peer@example.com.real.org',
    'peer@example.com.real.org.',
    'PEER@EXAMPLE.COM.REAL.ORG',
    'peer@example.test.real.org',
    'peer@notexample.com',
    'peer@my-example.com',
    'peer@example-com.org',
    'peer@example.co',
    'peer@example.co.uk',
    'peer@example.com.au',
    'peer@example.io',
    'peer@test.com',
    'peer@invalid.org',
    'peer@mail.contest',
    'peer@mail.tests',
    'peer@mail.localhost',
    'peer@mail.real.org',
    'peer.example.com@real.org',
    'peer@example.te\u017ft',
    'peer@example.com\u00e9.real.org',
    'peer@example.com.\u00e9real.org',
    'peer@example.com\u3002real.org',
    'peer@example.com\u200b.real.org',
    'peer@example.com.-real.org',
  ])('still refuses %s', (address) => {
    expect(reasons(`Send to ${address}`)).toEqual([
      { code: 'pii', path: 'AGENTS.md', detail: 'personal information (email address) at line 1' },
    ]);
  });

  it('refuses another address on the same line, and a profile term in a reserved one', () => {
    expect(reasons('peer@example.test, peer@real.org')).toHaveLength(1);
    expect(reasons('mailto:peer@example.test?cc=peer@real.org')).toHaveLength(1);
    expect(piiRule({ ...boundaryInput('peer@example.test'), profileNames: ['peer@example.test'] })).toEqual([
      expect.objectContaining({ detail: 'personal information (profile term) at line 1' }),
    ]);
  });
});

describe('phone detection in generated IDs', () => {
  it('accepts 10,000 generated game IDs in the actual template', () => {
    const template = readFileSync(
      new URL('../../../../packages/game-repo-template/templates/AGENTS.md', import.meta.url),
      'utf8',
    );
    const [heading, ...rest] = template.split('\n');
    const content = [
      ...Array.from({ length: 10_000 }, () => heading!.replaceAll('{{gameId}}', `g_${randomUUID()}`)),
      ...rest,
    ].join('\n');
    expect(reasons(content)).toEqual([]);
  }, 30_000);

  it.each(['+1 555 123 4567', '(555) 123-4567', '555-123-4567'])('still detects %s', (phone) => {
    expect(reasons(`Contact ${phone}`)).toEqual([
      expect.objectContaining({ detail: expect.stringContaining('phone number') }),
    ]);
  });

  it('detects a phone followed immediately by sentence punctuation', () => {
    expect(reasons('Call 555-123-4567.Thanks')).toHaveLength(1);
    expect(reasons('Call 555-123-4567.Dad')).toHaveLength(1);
  });

  it('ignores identifier tokens while detecting a phone on the same line', () => {
    expect(reasons('g_ece14169-0893-4659-bd44-37f0ee0e510e and 555-123-4567')).toHaveLength(1);
    expect(reasons('id abc14169-0893-4659 and 14169_0893-4659')).toEqual([]);
    expect(reasons('ece14169-0893-4659-bd44-37f0ee0e510e')).toEqual([]);
    expect(reasons('14169.0893-4659')).toEqual([]);
    expect(reasons('abc.14169-0893-4659')).toEqual([]);
    expect(reasons('1abc.14169-0893-4659')).toEqual([]);
    expect(reasons('g_abc.14169-0893-4659')).toEqual([]);
    expect(reasons('14169.0893-4659.')).toEqual([]);
    expect(reasons('14169-0893-4659.abc')).toEqual([]);
  });
});
