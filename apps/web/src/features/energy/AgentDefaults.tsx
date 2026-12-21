import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';

import type { AgentDefault, AgentDefaultsView, AgentEffort, AgentOption } from '@ogm/contracts/browser';

import { GlassRow, GlassSegmented, GlassSelect } from '../../components/glass';
import { api } from '../../lib/api/client';
import { useCapability } from '../../lib/api/capability';
import './agent-defaults.css';

const KEY = ['energy', 'agent-defaults'] as const;
// Up to four choices sit in a segmented control; more fall back to a select (SettingsModels2158 board).
const FEW = 4;

const title = (backend: string) => backend.charAt(0).toUpperCase() + backend.slice(1);

export function summary(value: AgentDefault): string {
  const name = [title(value.backend), value.model].filter(Boolean).join(' ');
  return value.effort ? `${name} · ${value.effort}` : name;
}

// A new backend starts on its first class and keeps the effort step, capped at the new backend's last one.
export function switchBackend(current: AgentDefault | null, from: AgentOption | undefined, to: AgentOption) {
  const step = current?.effort && from ? from.efforts.indexOf(current.effort) : -1;
  const effort = step < 0 ? null : (to.efforts[Math.min(step, to.efforts.length - 1)] ?? null);
  return { backend: to.backend, model: to.models[0] ?? null, effort } satisfies AgentDefault;
}

/** Settings > New tickets: the model, class and effort a maker's next ticket runs on (#2158). */
export function AgentDefaults() {
  // Only a maker's account files tickets.
  return useCapability().data?.capability === 'creator' ? <Picker /> : null;
}

function Picker() {
  const queryClient = useQueryClient();
  const view = useQuery({ queryKey: KEY, queryFn: () => api<AgentDefaultsView>('/energy/agent-defaults') });
  const save = useMutation({
    mutationFn: (value: AgentDefault) =>
      api<AgentDefaultsView>('/energy/agent-defaults', { method: 'PUT', reauthenticate: true, json: value }),
    onSuccess: (next) => queryClient.setQueryData(KEY, next),
  });
  const options = view.data?.options ?? null;
  const value = save.isPending ? save.variables : (view.data?.value ?? null);
  const current = options?.find(({ backend }) => backend === value?.backend);
  // With aiur switched off no new-ticket default applies, so the row is not shown.
  if (view.data?.source === 'off') return null;

  return (
    <section className="settings-section" aria-labelledby="settings-new-tickets" data-part="defaults">
      <h2 className="settings-cap" id="settings-new-tickets">
        New tickets
      </h2>
      <GlassRow className="agent-defaults">
        {view.isPending ? (
          <p>Loading…</p>
        ) : !options?.length ? (
          <p role="alert">Unavailable</p>
        ) : (
          <>
            <Choice
              label="Model"
              value={value?.backend ?? ''}
              disabled={save.isPending}
              options={options.map(({ backend }) => ({ value: backend, label: title(backend) }))}
              onChange={(backend) =>
                save.mutate(
                  switchBackend(
                    value,
                    current,
                    options.find((o) => o.backend === backend)!,
                  ),
                )
              }
            />
            {value && current && current.models.length > 0 && (
              <Choice
                label="Class"
                value={value.model ?? ''}
                disabled={save.isPending}
                options={current.models.map((model) => ({ value: model, label: model }))}
                onChange={(model) => save.mutate({ ...value, model })}
              />
            )}
            {value && current && (
              <Choice
                label="Effort"
                value={value.effort ?? ''}
                disabled={save.isPending}
                options={current.efforts.map((effort) => ({ value: effort, label: effort }))}
                onChange={(effort) => save.mutate({ ...value, effort: effort as AgentEffort })}
              />
            )}
            {value && (
              <p className="agent-defaults-summary" data-part="summary">
                Your next ticket runs on <b>{summary(value)}</b>.
              </p>
            )}
            {save.isError && <p role="alert">Not saved</p>}
          </>
        )}
      </GlassRow>
      <p className="agent-defaults-source">Options are what aiur config lists for each model.</p>
    </section>
  );
}

function Choice({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  disabled: boolean;
  onChange(value: string): void;
}) {
  const id = useId();
  return (
    <>
      <span className="agent-defaults-label" id={id}>
        {label}
      </span>
      {options.length <= FEW ? (
        <GlassSegmented label={label} value={value} options={options} disabled={disabled} onValueChange={onChange} />
      ) : (
        <GlassSelect aria-labelledby={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          {value === '' && <option value="" />}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </GlassSelect>
      )}
    </>
  );
}
