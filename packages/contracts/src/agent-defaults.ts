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
    // Where the options come from: unset is aiur's config, 'host' this host's OGM_AGENT_ROUTES while aiur is off. 'off'
    // is aiur off with no such list: no new-ticket default applies and the row is hidden.
    source: z.enum(['off', 'host']).optional(),
  })
  .strict();

// One ticket's model, class and effort in its chat's Ticket tab (#2158): what its labels say, the reader's Settings
// default beside it, and what aiur's config offers.
export const TicketAgentView = z
  .object({
    value: AgentDefault.nullable(),
    // The effort label a rung set without a model label (a mock's `model:low`); null when value carries it or none is set.
    effort: AgentEffort.nullable(),
    default: AgentDefault.nullable(),
    options: z.array(AgentOption).nullable(),
    // false for a reader who may see the ticket but not change it (a review admin who is not the game's editor).
    editable: z.boolean(),
    source: z.literal('off').optional(),
  })
  .strict();

// Admins only: the routes work runs on, in order, each with what is left of its login (#2158).
export const AgentPriorityView = z
  .object({
    // null: nothing could list the routes.
    routes: z
      .array(
        z
          .object({
            backend: z.string().min(1),
            account: z.string().min(1).nullable(),
            // The class the route is pinned to; null when it takes any.
            model: z.string().min(1).nullable(),
            leftPercent: z.number().min(0).max(100).nullable(),
            // The monthly plan an admin entered for this provider; null until one is.
            planUsdPerMonth: z.number().min(0).nullable(),
          })
          .strict(),
      )
      .nullable(),
    // Who owns the order: aiur's config, this host's OGM_AGENT_ROUTES, or nobody (aiur off and no list set).
    source: z.enum(['aiur', 'host', 'off']),
  })
  .strict();

// The effort a ticket's labels name, whatever its model labels say.
export function effortFromLabels(labels: string[]): AgentEffort | null {
  return AgentEffort.options.find((step) => labels.includes(`model:${step}`)) ?? null;
}

// Reads a ticket's `model:` labels back against the configured options; a label no option names is not a choice.
export function agentFromLabels(labels: string[], options: AgentOption[]): AgentDefault | null {
  const names = labels.flatMap((label) => (label.startsWith('model:') ? [label.slice('model:'.length)] : []));
  const effort = effortFromLabels(labels);
  for (const name of names) {
    for (const option of options) {
      if (name === option.backend) return { backend: option.backend, model: null, effort };
      const model = option.models.find((m) => m === name || `${option.backend}-${m}` === name);
      if (model) return { backend: option.backend, model, effort };
    }
  }
  return null;
}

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
export type TicketAgentView = z.infer<typeof TicketAgentView>;
export type AgentPriorityView = z.infer<typeof AgentPriorityView>;
