import { describe, expect, it } from 'vitest';

import { AGENT_DEFAULT_SCOPES, AgentSignInRequestSchema, agentScopes, readAgentUserCode } from '../src/agents.js';

describe('agent sign-in', () => {
  it('reads a code the way people type it, and nothing that cannot be one', () => {
    for (const typed of ['BCDF-GHJK', 'bcdfghjk', ' bcdf ghjk '])
      expect(readAgentUserCode(typed), typed).toBe('BCDF-GHJK');
    for (const typed of ['', 'BCDF-GHJ', 'BCDF-GHJKL', 'BCDF-GHJA', 'BCDF-GH10', '../../me'])
      expect(readAgentUserCode(typed), typed).toBeUndefined();
  });

  it('always reads, keeps one order and drops doubles', () => {
    expect(agentScopes(['publish', 'make', 'make'])).toEqual(['read', 'make', 'publish']);
    expect(agentScopes([])).toEqual(['read']);
  });

  it('ticks no publishing, sharing or administration by default', () => {
    expect(AGENT_DEFAULT_SCOPES).toEqual(['read', 'make']);
  });

  it('refuses names that could disguise themselves on the approval page', () => {
    const request = { clientName: 'Codex', machineName: 'Laptop', scopes: ['read'] };
    expect(AgentSignInRequestSchema.safeParse(request).success).toBe(true);
    for (const clientName of ['', '  ', 'a\nb', 'a\u202eb', 'a\u200bb', 'x'.repeat(200)])
      expect(AgentSignInRequestSchema.safeParse({ ...request, clientName }).success, JSON.stringify(clientName)).toBe(
        false,
      );
  });
});
