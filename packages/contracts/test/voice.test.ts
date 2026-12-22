import { describe, expect, it } from 'vitest';

import { BriefingPush, InstructResponse, VoiceTarget } from '../src/voice.js';

describe('voice instruction receipt', () => {
  it.each(['delivered', 'queued_at_reset', 'needs_choice', 'failed'] as const)('accepts the %s status', (status) => {
    expect(InstructResponse.parse({ delivery_id: 'voice-receipt', status })).toEqual({
      delivery_id: 'voice-receipt',
      status,
    });
  });

  it('rejects a receipt without a known status', () => {
    expect(InstructResponse.safeParse({ delivery_id: 'voice-receipt' }).success).toBe(false);
    expect(InstructResponse.safeParse({ delivery_id: 'voice-receipt', status: 'maybe' }).success).toBe(false);
  });
});

describe('ticket voice target', () => {
  it("names a game's or core's ticket Conversation", () => {
    expect(
      VoiceTarget.parse({ kind: 'ticket', game_id: 'core', ticket: '2275', daemon: 'pc', creator_id: 'u' }),
    ).toEqual({ kind: 'ticket', game_id: 'core', ticket: '2275', daemon: 'pc', creator_id: 'u' });
    expect(
      BriefingPush.safeParse({ target_key: 'ticket:core:2275', observed_at: '2026-12-11T00:00:00.000Z' }).success,
    ).toBe(true);
  });

  it('rejects a ticket that is not a number', () => {
    expect(VoiceTarget.safeParse({ kind: 'ticket', game_id: 'core', ticket: '#7', creator_id: 'u' }).success).toBe(
      false,
    );
  });
});

describe('executor voice target', () => {
  // The Executor thread is the instance's one conversation: a target for any game would let voice reach it from a game.
  it('names only the owner of the core thread', () => {
    expect(VoiceTarget.parse({ kind: 'executor', game_id: 'core', creator_id: 'u' })).toEqual({
      kind: 'executor',
      game_id: 'core',
      creator_id: 'u',
    });
    expect(VoiceTarget.safeParse({ kind: 'executor', game_id: 'g1', creator_id: 'u' }).success).toBe(false);
    expect(BriefingPush.safeParse({ target_key: 'executor:u', observed_at: '2026-12-11T00:00:00.000Z' }).success).toBe(
      true,
    );
  });
});

describe('private game conversation voice target', () => {
  const target = {
    kind: 'game_conversation',
    game_id: 'g1',
    creator_id: 'u',
    session_id: '2d4ef52e-dff0-4ab0-aa81-130969d28704',
    branch_id: 'version-2',
  };
  it('names a specific conversation branch and session', () => {
    expect(VoiceTarget.parse(target)).toEqual(target);
    expect(VoiceTarget.parse({ ...target, branch_id: 'main' })).toEqual({ ...target, branch_id: 'main' });
    expect(
      BriefingPush.safeParse({ target_key: 'game_conversation:g1:u:session', observed_at: '2026-12-11T00:00:00.000Z' })
        .success,
    ).toBe(true);
  });

  it.each([undefined, '', 'x'.repeat(129)])('requires a bounded branch ID (%s)', (branch_id) => {
    expect(VoiceTarget.safeParse({ ...target, branch_id }).success).toBe(false);
  });

  it('requires a call session UUID', () => {
    expect(VoiceTarget.safeParse({ ...target, session_id: 'session' }).success).toBe(false);
  });
});
