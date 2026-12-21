import { describe, expect, it } from 'vitest';

import {
  AgentDefault,
  agentDefaultLabels,
  agentFromLabels,
  effortFromLabels,
  type AgentOption,
} from '../src/agent-defaults.js';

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

describe("a ticket's model labels read back (#2158)", () => {
  const options: AgentOption[] = [
    { backend: 'claude', models: ['opus-5-5', 'claude-sonnet-5'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { backend: 'codex', models: [], efforts: ['low', 'medium'] },
  ];

  it('reads the labels it writes, with or without a class', () => {
    for (const value of [
      { backend: 'claude', model: 'opus-5-5', effort: 'high' as const },
      { backend: 'claude', model: 'claude-sonnet-5', effort: null },
      { backend: 'codex', model: null, effort: 'low' as const },
    ]) {
      const labels = agentDefaultLabels(value);
      expect(agentFromLabels(['agent:todo', labels.model, ...(labels.effort ? [labels.effort] : [])], options)).toEqual(
        value,
      );
    }
  });

  it('ignores a model label the configured options do not name', () => {
    expect(agentFromLabels(['model:gemini-pro', 'model:high'], options)).toBeNull();
    expect(agentFromLabels(['model:max'], options)).toBeNull();
    expect(effortFromLabels(['phase:mock', 'model:low'])).toBe('low');
  });
});
