import { z } from 'zod';

// Account-wide model, class and effort for a creator's new tickets (#2158). aiur owns routing; OGM records the
// creator's choice and hands it to aiur as the per-ticket override labels aiur already reads when a job is filed:
// `model:<backend>[-<class>]` and `model:<effort>`. A label the workflow already set wins over the default.

// aiur's effort override values (ModelGrammar.effort_override_values).
export const AgentEffort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);

export const AgentName = z
  .string()
  .min(1)
  .max(40)
  // aiur's label grammar takes [A-Za-z0-9.-] after `model:`; a name it cannot read back is never offered or saved.
  .regex(/^[a-z0-9][a-z0-9.-]*$/u);

export const AgentDefault = z
  .object({
    backend: AgentName,
    // The class (aiur's model variant); null leaves it to aiur's routing.
    model: AgentName.nullable(),
    // null leaves it to aiur's routing.
    effort: AgentEffort.nullable(),
  })
  .strict()
  // GitHub refuses a label over 50 characters.
  .refine((value) => agentDefaultLabels(value).model.length <= 50, { message: 'label_too_long' });

// What aiur's config lists for one backend: its classes and the efforts it accepts.
export const AgentOption = z
  .object({ backend: AgentName, models: z.array(AgentName), efforts: z.array(AgentEffort) })
  .strict();

export const AgentDefaultsView = z
  .object({
    value: AgentDefault.nullable(),
    // null: aiur's configured routes could not be read, so no choice can be offered.
    options: z.array(AgentOption).nullable(),
    // 'off': aiur is switched off, so no new-ticket default applies and the row is hidden.
    source: z.literal('off').optional(),
  })
  .strict();

// The labels aiur reads for a default; a class already prefixed with its backend is not prefixed again.
export function agentDefaultLabels(value: { backend: string; model: string | null; effort: AgentEffort | null }): {
  model: string;
  effort: string | null;
} {
  const name =
    value.model === null
      ? value.backend
      : value.model.startsWith(`${value.backend}-`)
        ? value.model
        : `${value.backend}-${value.model}`;
  return {
    model: `model:${name}`,
    effort: value.effort === null ? null : `model:${value.effort}`,
  };
}

export type AgentEffort = z.infer<typeof AgentEffort>;
export type AgentDefault = z.infer<typeof AgentDefault>;
export type AgentOption = z.infer<typeof AgentOption>;
export type AgentDefaultsView = z.infer<typeof AgentDefaultsView>;
