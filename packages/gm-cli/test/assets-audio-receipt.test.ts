import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AssetProvenanceReceipt } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { SYNTY } from './assets-fixture.js';
import { gm } from './helpers.js';
import { entry, setup, sha, TORCH_PIN } from './receipt-fixture.js';

/* Offline audio producers (#3219): a mock broker voice record, a procedural render and a hand-assembled clip. */
const LINE = 'audio/voice/nice-one.wav';
const LINE_TEXT = '[excited] Nice one!';

async function game() {
  const ctx = await setup();
  mkdirSync(join(ctx.cwd, 'audio/voice'), { recursive: true });
  mkdirSync(join(ctx.cwd, 'audio/sfx'), { recursive: true });
  return ctx;
}

function voiceRecord(cwd: string, voiceId = 'synthVoice01') {
  /* The shape request-mock.py writes beside a broker line: request plus broker result, including the line's text. */
  const record = {
    id: 'nice-one-01',
    kind: 'voice',
    prompt: LINE_TEXT,
    voice_id: voiceId,
    voice_model: 'eleven_v3',
    ok: true,
    file: 'nice-one-01.mp3',
  };
  writeFileSync(join(cwd, 'audio/voice/nice-one-01.json'), JSON.stringify(record));
  return 'audio/voice/nice-one-01.json';
}

async function receiptFor(cwd: string, env: Record<string, string>, path: string, ...flags: string[]) {
  const result = await gm(['assets', 'audio-receipt', path, ...flags, '--out', 'r.json'], { cwd, env });
  expect(result.code).toBe(0);
  const text = readFileSync(join(cwd, 'r.json'), 'utf8');
  return { text, receipt: JSON.parse(text) as AssetProvenanceReceipt, err: result.err };
}

const register = (cwd: string, env: Record<string, string>, path: string) =>
  gm(['assets', 'register', path, '--receipt', 'r.json', '--game', 'g1'], { cwd, env });

describe('gm assets audio-receipt hands audio provenance to gm assets register (#3219)', () => {
  it('keeps a mock voice line AI-generated through encode and registration without its text', async () => {
    const { cwd, env } = await game();
    /* The broker returned MP3; the game ships a re-encoded WAV, so the receipt hashes the final bytes. */
    writeFileSync(join(cwd, LINE), 'RIFF-encoded-line');
    const { text, receipt } = await receiptFor(cwd, env, LINE, '--voice-record', voiceRecord(cwd));

    expect(receipt).toMatchObject({
      kind: 'generated',
      producer: { type: 'skill', name: 'gm-voiceover' },
      ai_generated: true,
      model: { provider: 'elevenlabs', name: 'eleven_v3' },
      prompt: { status: 'recorded', ref: 'voice-line:nice-one-01' },
      output: { kind: 'audio', path: LINE, sha256: sha('RIFF-encoded-line') },
      rights_evidence: 'elevenlabs-voice:synthVoice01',
      lineage: 'complete',
    });
    expect(text).not.toContain('Nice one');

    expect((await register(cwd, env, LINE)).code).toBe(0);
    expect(entry(cwd, 't3:g1/audio/voice/nice-one')).toMatchObject({
      sha256: sha('RIFF-encoded-line'),
      license: 'MIT',
      meta: { generation: { method: 'ai', tool: 'gm-voiceover' } },
      provenance: { status: 'asserted', receipt: { ai_generated: true } },
    });
  });

  it('records a procedural render by script and revision as a verified original', async () => {
    const { cwd, env } = await game();
    writeFileSync(join(cwd, 'audio/sfx/coin.wav'), 'RIFF-zzfx-coin');
    const { receipt } = await receiptFor(
      cwd,
      env,
      'audio/sfx/coin.wav',
      '--origin',
      'synthesis',
      '--script',
      'tools/render-sfx.ts',
      '--revision',
      '0123456789abcdef0123456789abcdef01234567',
    );
    expect(receipt).toMatchObject({
      kind: 'hand-built',
      producer: { type: 'tool', name: 'tools/render-sfx.ts', version: '0123456789abcdef0123456789abcdef01234567' },
      ai_generated: false,
      prompt: { status: 'not-applicable' },
      inputs: [],
      lineage: 'complete',
    });
    expect(receipt.model).toBeUndefined();

    expect((await register(cwd, env, 'audio/sfx/coin.wav')).code).toBe(0);
    const registered = entry(cwd, 't3:g1/audio/sfx/coin')!;
    expect(registered).toMatchObject({ license: 'MIT', provenance: { status: 'asserted', license_source: 'default' } });
    expect(registered.meta?.generation).toBeUndefined();
  });

  it('refuses a synthesis receipt without its script revision', async () => {
    const { cwd, env } = await game();
    writeFileSync(join(cwd, 'audio/sfx/coin.wav'), 'RIFF-zzfx-coin');
    const args = ['assets', 'audio-receipt', 'audio/sfx/coin.wav', '--origin', 'synthesis', '--script', 'x.ts'];
    const result = await gm(args, { cwd, env });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('script and revision');
  });
});

describe('gm assets audio-receipt carries library sample rights and gaps (#3219)', () => {
  it('lets a library sample in a hand-assembled clip contribute its source rights', async () => {
    const { cwd, env } = await game();
    writeFileSync(join(cwd, 'audio/sfx/torch.wav'), 'RIFF-assembled');
    const { receipt } = await receiptFor(
      cwd,
      env,
      'audio/sfx/torch.wav',
      '--origin',
      'assembled',
      '--from',
      `${SYNTY}=${TORCH_PIN}`,
    );
    expect(receipt).toMatchObject({
      kind: 'composition',
      inputs: [{ role: 'contributing', id: SYNTY, pin: TORCH_PIN }],
    });

    expect((await register(cwd, env, 'audio/sfx/torch.wav')).code).toBe(0);
    expect(entry(cwd, 't3:g1/audio/sfx/torch')).toMatchObject({
      license: 'LicenseRef-synty-personal',
      rights: { audience: 'private', redistribution: 'in-build' },
      derived_from: [SYNTY],
      provenance: { status: 'asserted', license_source: 'inherited' },
    });
  });

  it('keeps a voice line without voice rights, or a sample without its pin, unresolved', async () => {
    const { cwd, env } = await game();
    writeFileSync(join(cwd, LINE), 'RIFF-encoded-line');
    const voice = await receiptFor(cwd, env, LINE, '--voice-record', voiceRecord(cwd, ''));
    expect(voice.receipt).toMatchObject({ lineage: 'unresolved' });
    expect(voice.receipt.rights_evidence).toBeUndefined();
    expect(voice.err.join('\n')).toContain('unresolved');
    expect((await register(cwd, env, LINE)).code).toBe(0);
    expect(entry(cwd, 't3:g1/audio/voice/nice-one')).toMatchObject({
      license: 'NOASSERTION',
      rights: { uses: ['placeholder'] },
      provenance: { status: 'unresolved' },
    });

    writeFileSync(join(cwd, 'audio/sfx/torch.wav'), 'RIFF-assembled');
    await receiptFor(cwd, env, 'audio/sfx/torch.wav', '--origin', 'assembled', '--from', SYNTY);
    expect((await register(cwd, env, 'audio/sfx/torch.wav')).code).toBe(0);
    expect(entry(cwd, 't3:g1/audio/sfx/torch')).toMatchObject({
      license: 'NOASSERTION',
      provenance: { status: 'unresolved', gaps: expect.arrayContaining([`${SYNTY} has no pin`]) },
    });
  });
});
