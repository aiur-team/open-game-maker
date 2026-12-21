import { describe, expect, it } from 'vitest';

import { AgentDefault, agentDefaultLabels } from '../src/agent-defaults.js';

// aiur reads `model:<backend>-<variant>` and `model:<effort>` (model_grammar.ex); GitHub caps a label at 50 characters.
describe('agent default labels (#2158)', () => {
  it('names the class once, even when aiur lists it with its backend prefix', () => {
    expect(agentDefaultLabels({ backend: 'claude', model: 'opus-5-5', effort: 'max' })).toEqual({
      model: 'model:claude-opus-5-5',
      effort: 'model:max',
    });
    expect(agentDefaultLabels({ backend: 'codex', model: 'codex-mini', effort: null })).toEqual({
      model: 'model:codex-mini',
      effort: null,
    });
    expect(agentDefaultLabels({ backend: 'codex', model: null, effort: null }).model).toBe('model:codex');
  });

  it('refuses a default aiur or GitHub could not take as a label', () => {
    const fits = { backend: 'claude', model: 'a'.repeat(37), effort: null };
    expect(agentDefaultLabels(fits).model).toHaveLength(50);
    expect(AgentDefault.safeParse(fits).success).toBe(true);
    expect(AgentDefault.safeParse({ ...fits, model: 'a'.repeat(38) }).success).toBe(false);
    // An underscore is outside aiur's label grammar, so the label would be silently ignored.
    expect(AgentDefault.safeParse({ backend: 'claude', model: 'opus_5', effort: null }).success).toBe(false);
  });
});
