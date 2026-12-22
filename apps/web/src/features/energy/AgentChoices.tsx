import { useId } from 'react';

import type { AgentDefault, AgentEffort, AgentOption } from '@ogm/contracts/browser';

import { GlassSegmented, GlassSelect } from '../../components/glass';

// Up to four choices sit in a segmented control; more fall back to a select (SettingsModels2158 board).
const FEW = 4;

const title = (backend: string) => backend.charAt(0).toUpperCase() + backend.slice(1);

export function summary(value: AgentDefault): string {
  const name = [title(value.backend), value.model].filter(Boolean).join(' ');
  return value.effort ? `${name} · ${value.effort}` : name;
}

// A new backend starts on its first class and keeps the effort step, capped at the new backend's last one; with no
// backend yet (a ticket with only an effort label) the effort is kept when the new backend offers it.
export function switchBackend(current: AgentDefault | null, from: AgentOption | undefined, to: AgentOption) {
  const step = current?.effort ? (from ?? to).efforts.indexOf(current.effort) : -1;
  const effort = step < 0 ? null : (to.efforts[Math.min(step, to.efforts.length - 1)] ?? null);
  return { backend: to.backend, model: to.models[0] ?? null, effort } satisfies AgentDefault;
}

/** Model, Class and Effort: one picker for Settings > New tickets and a ticket's Ticket tab (#2158). */
export function AgentChoices({
  value,
  options,
  disabled,
  onPick,
}: {
  value: AgentDefault | null;
  options: AgentOption[];
  disabled: boolean;
  onPick(value: AgentDefault): void;
}) {
  const current = options.find(({ backend }) => backend === value?.backend);
  return (
    <>
      <Choice
        label="Model"
        value={value?.backend ?? ''}
        disabled={disabled}
        options={options.map(({ backend }) => ({ value: backend, label: title(backend) }))}
        onChange={(backend) =>
          onPick(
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
          disabled={disabled}
          options={current.models.map((model) => ({ value: model, label: model }))}
          onChange={(model) => onPick({ ...value, model })}
        />
      )}
      {value && current && (
        <Choice
          label="Effort"
          value={value.effort ?? ''}
          disabled={disabled}
          options={current.efforts.map((effort) => ({ value: effort, label: effort }))}
          onChange={(effort) => onPick({ ...value, effort: effort as AgentEffort })}
        />
      )}
    </>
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
