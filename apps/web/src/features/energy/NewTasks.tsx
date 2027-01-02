import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import {
  AGENT_MODELS,
  AgentBackend,
  formatRoute,
  parseRoute,
  RouteEffort,
  TASK_SIZES,
  type AgentRoute,
  type AgentRules,
  type TaskSize,
} from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassGrip, GlassMenuItem, GlassRow, GlassSegmented, GlassSwitch } from '../../components/glass';
import { api } from '../../lib/api/client';
import { SettingsSheet } from '../../routes/settings/SettingsSheet';
import './new-tasks.css';

const KEY = ['energy', 'agent-rules'] as const;
const PATH = '/energy/agent-rules';
const HOW: { value: AgentRules['account_selection']; label: string }[] = [
  { value: 'priority', label: 'In order' },
  { value: 'balance', label: 'Even' },
  { value: 'headroom', label: 'Smart' },
];
const SIZES: Record<TaskSize, string> = { '1': 'Tiny', '2': 'Small', '3': 'Medium', '4': 'Large', '5': 'Huge' };
const ICON: Record<AgentBackend, string> = { claude: 'controlsAuto', codex: 'agent' };
const AUTO = 'auto';
const word = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

const routesOf = (rules: AgentRules, size: TaskSize) => rules.routing[size].map((route) => parseRoute(route)!);

/** Settings > Agents > New tasks (#5123): which agent a new task gets, and its model for each size of task. */
export function NewTasks() {
  const queryClient = useQueryClient();
  const rules = useQuery({ queryKey: KEY, queryFn: () => api<AgentRules | null>(PATH) });
  const save = useMutation({
    // One after the other: each sends all the rules, so the last change must arrive last.
    scope: { id: PATH },
    mutationFn: (next: AgentRules) => api<AgentRules>(PATH, { method: 'PUT', reauthenticate: true, json: next }),
    onError: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  const [size, setSize] = useState<TaskSize | null>(null);
  if (rules.isPending) return <p role="status">Loading…</p>;
  if (rules.isError) return <p role="alert">Could not load how new tasks run.</p>;

  const { data } = rules;
  if (!data) return null;
  const change = (part: Partial<AgentRules>) => {
    // From the cache, which already has a change made a moment ago.
    const next = { ...queryClient.getQueryData<AgentRules>(KEY)!, ...part };
    queryClient.setQueryData(KEY, next);
    save.mutate(next);
  };
  return (
    <>
      <section className="settings-section" aria-label="New tasks">
        <h2 className="settings-cap">New tasks</h2>
        <GlassRow className="settings-row new-tasks-how">
          <span>Pick an agent</span>
          <GlassSegmented
            label="Pick an agent"
            rim="glass"
            value={data.account_selection}
            options={HOW}
            onValueChange={(how) => change({ account_selection: how as AgentRules['account_selection'] })}
          />
        </GlassRow>
        {save.isError && <p role="alert">Change could not be saved. Try again.</p>}
      </section>
      <Order priority={data.priority} onChange={(priority) => change({ priority })} />
      <section className="settings-section" aria-label="Model by task size">
        <h2 className="settings-cap">Model by task size</h2>
        <div className="settings-group">
          {TASK_SIZES.map((each) => (
            <GlassMenuItem key={each} className="settings-row" onClick={() => setSize(each)}>
              <span className="settings-icon new-tasks-size" aria-hidden="true">
                {TASK_SIZES.map((bar) => (
                  <i key={bar} data-on={bar <= each || undefined} />
                ))}
              </span>
              <span className="settings-grow">
                {SIZES[each]}
                <small>{summary(data, each)}</small>
              </span>
              <Icon name="forward" />
            </GlassMenuItem>
          ))}
        </div>
      </section>
      {size && (
        <SizeSheet
          title={`${SIZES[size]} tasks`}
          routes={routesOf(data, size)}
          on={data.priority}
          onClose={() => setSize(null)}
          onSave={(routes) => {
            change({ routing: { ...data.routing, [size]: routes.map(formatRoute) } });
            setSize(null);
          }}
        />
      )}
    </>
  );
}

/** What a task of this size runs on, for each agent that is on, first choice first. */
function summary(rules: AgentRules, size: TaskSize): string {
  const routes = routesOf(rules, size);
  return rules.priority
    .map((backend) => routes.find((route) => route.backend === backend)!)
    .map(({ model, effort }) => `${word(model)} · ${word(effort ?? AUTO)}`)
    .join(', ');
}

function Order({ priority, onChange }: { priority: AgentBackend[]; onChange(priority: AgentBackend[]): void }) {
  return (
    <section className="settings-section" aria-label="Order">
      <h2 className="settings-cap">Order</h2>
      <div className="settings-group">
        {[...priority, ...AgentBackend.options.filter((each) => !priority.includes(each))].map((backend) => {
          const index = priority.indexOf(backend);
          const on = index >= 0;
          return (
            <GlassRow key={backend} className="settings-row" data-grip-row>
              {on && priority.length > 1 && (
                <GlassGrip
                  label={`Move ${word(backend)}`}
                  index={index}
                  count={priority.length}
                  onMove={(to) => {
                    const next = priority.filter((each) => each !== backend);
                    next.splice(to, 0, backend);
                    onChange(next);
                  }}
                />
              )}
              <span className="settings-icon" aria-hidden="true">
                <Icon name={ICON[backend]} />
              </span>
              <span className="settings-grow">{word(backend)}</span>
              <GlassSwitch
                aria-label={`Use ${word(backend)}`}
                checked={on}
                disabled={on && priority.length === 1}
                onCheckedChange={(use) =>
                  onChange(use ? [...priority, backend] : priority.filter((each) => each !== backend))
                }
              />
            </GlassRow>
          );
        })}
      </div>
    </section>
  );
}

function SizeSheet({
  title,
  routes,
  on,
  onClose,
  onSave,
}: {
  title: string;
  routes: AgentRoute[];
  on: AgentBackend[];
  onClose(): void;
  onSave(routes: AgentRoute[]): void;
}) {
  const [draft, setDraft] = useState(routes);
  return (
    <SettingsSheet
      title={title}
      onClose={onClose}
      actions={
        <GlassButton tone="go" block onClick={() => onSave(draft)}>
          Save
        </GlassButton>
      }
    >
      {on.map((backend) => {
        const { model, effort } = draft.find((route) => route.backend === backend)!;
        const set = (part: Partial<AgentRoute>) =>
          setDraft(draft.map((route) => (route.backend === backend ? { ...route, ...part } : route)));
        return (
          <section className="settings-section new-tasks-agent" key={backend} aria-label={word(backend)}>
            <h3 className="settings-cap">{word(backend)}</h3>
            <GlassRow className="new-tasks-choices">
              <GlassSegmented
                rim="glass"
                label={`${word(backend)} model`}
                value={model}
                options={AGENT_MODELS[backend].map((value) => ({ value, label: word(value) }))}
                onValueChange={(value) => set({ model: value })}
              />
              <GlassSegmented
                rim="glass"
                label={`${word(backend)} effort`}
                value={effort ?? AUTO}
                options={[AUTO, ...RouteEffort.options].map((value) => ({ value, label: word(value) }))}
                onValueChange={(value) => set({ effort: value === AUTO ? null : (value as RouteEffort) })}
              />
            </GlassRow>
          </section>
        );
      })}
    </SettingsSheet>
  );
}
