import type { AgentPriorityView, EnergySource } from '@ogm/contracts/browser';
import { useAgentDefaults, useAgentPriority, useEnergy } from './api';
import { age } from './EnergyWindows';
import { periodText, resetText } from './resource-format';
import { bindingReading, modelReadings, remainingPercent } from './resource-readings';
import './resources-models.css';

// Ported from docs/design/ux-canvas/project/SettingsModels2158.dc.html: Minerals by model from page="resources" (lines
// 151-163) and page="admin" (183-191), the priority order from page="admin" (172-181).
const NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', openrouter: 'OpenRouter' };
const PROVIDERS = ['claude', 'codex'] as const;

/** What is left of each model's own allowance. An admin's rows name the classes as pills beside the logo. */
export function MineralsByModel({ admin = false }: { admin?: boolean }) {
  const sources = useEnergy().data?.sources ?? [];
  const options = useAgentDefaults().data?.options;
  const models = PROVIDERS.map((provider) => ({ provider, readings: modelReadings(sources, provider) })).filter(
    ({ readings }) => readings.length > 0,
  );
  if (models.length === 0) return null;
  return (
    <section className="sec" aria-label="Minerals by model" data-part="models">
      <div className="cap">Minerals by model</div>
      <div className="sm-mods rows">
        {models.map(({ provider, readings }) => (
          <ModelRow
            key={provider}
            provider={provider}
            readings={readings}
            classes={options?.find(({ backend }) => backend === provider)?.models ?? []}
            admin={admin}
          />
        ))}
      </div>
    </section>
  );
}

function ModelRow({
  provider,
  readings,
  classes,
  admin,
}: {
  provider: (typeof PROVIDERS)[number];
  readings: EnergySource[];
  classes: string[];
  admin: boolean;
}) {
  const name = NAMES[provider]!;
  const left = remainingPercent(readings);
  const binding = bindingReading(readings);
  // With no reset to show, the reading's age says how far to trust the figure.
  const observedAt = binding?.resetsAt ? null : (binding ?? readings.find((reading) => reading.observedAt))?.observedAt;
  return (
    <div className="row sm-mod" role="group" aria-label={name} data-model={provider}>
      <div className="hd">
        <ModelLogo backend={provider} />
        {admin ? (
          <div className="sm-class-pills">
            {classes.map((model, index) => (
              <span className={`pill sm-class-${index}`} key={model}>
                {model}
              </span>
            ))}
          </div>
        ) : (
          <div style={{ minWidth: 0 }}>
            <div className="t">{name}</div>
            {classes.length > 0 && <div className="s">{classes.join(' · ')}</div>}
          </div>
        )}
        <div className="pct">
          {left === null ? '?' : `${left}%`}
          <small>{left === null ? 'unknown' : 'left'}</small>
        </div>
      </div>
      <Allowance name={name} left={left} />
      <div className="sm-rs">
        {binding?.resetsAt ? (
          <span>Resets {resetText(binding.resetsAt)}</span>
        ) : (
          <span className="unk">Reset time unknown</span>
        )}
        <span>{observedAt ? `Reading ${age(observedAt)}` : binding && periodText(binding)}</span>
      </div>
    </div>
  );
}

function Allowance({ name, left }: { name: string; left: number | null }) {
  if (left === null) return <div className="bar thin unk" role="img" aria-label={`${name} allowance unknown`} />;
  return (
    <div
      className="bar thin min"
      role="meter"
      aria-label={`${name} left`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={left}
    >
      <b style={{ width: `${left}%` }} />
    </div>
  );
}

// An OpenRouter route shows the logo of the model it runs, as on the board; a backend with no logo shows its initial.
function ModelLogo({ backend, model, small = false }: { backend: string; model?: string | null; small?: boolean }) {
  const logo = PROVIDERS.find((provider) => backend === provider || model?.includes(provider));
  const name = NAMES[backend] ?? backend;
  return (
    <span className={`sm-ic${small ? ' sm-brand' : ''}${logo ? ` sm-${logo}` : ''}`} role="img" aria-label={name}>
      {logo ? <img src={`/resources/${logo}.svg`} alt="" /> : name.charAt(0).toUpperCase()}
    </span>
  );
}

type Route = NonNullable<AgentPriorityView['routes']>[number];

/** Admins only: the order work picks its model in, read-only. Hidden while nothing on this host owns an order. */
export function ModelPriority() {
  const { data, isError } = useAgentPriority();
  if (!isError && (!data || data.source === 'off')) return null;
  return (
    <section className="sec rs-aside" aria-label="Priority order" data-part="priority">
      <div className="cap">
        Priority order <span className="sm-ro">READ-ONLY</span>
      </div>
      {data?.routes ? (
        <div className="ulist">
          {data.routes.map((route, index) => (
            <PriorityRow key={index} position={index + 1} route={route} />
          ))}
        </div>
      ) : (
        <div className="sub" role="alert">
          Unavailable
        </div>
      )}
      {data && (
        <div className="sm-src">
          {data.source === 'aiur' ? (
            <>
              From <code>agent.priority</code> in aiur config; the daemon reloads it live. Change it there, not here.
            </>
          ) : (
            <>
              From <code>OGM_AGENT_ROUTES</code> on the API host. Change it there, not here.
            </>
          )}
        </div>
      )}
    </section>
  );
}

// The logo already names the model, so its pill drops that part: "anthropic/claude-sonnet-5" reads "sonnet-5".
const className = (model: string) => model.replace(/^.*\//u, '').replace(/^(?:claude|codex)-/u, '');

function PriorityRow({ position, route }: { position: number; route: Route }) {
  const { backend, account, model, leftPercent, planUsdPerMonth } = route;
  const name = [backend, account && `@${account}`, model && `:${model}`].filter(Boolean).join('');
  // The logo names the model, so a route on any login needs no words beside it, unless the logo is another backend's.
  const login = account ? account.charAt(0).toUpperCase() + account.slice(1) : null;
  const label = login ?? (PROVIDERS.some((provider) => provider === backend) ? null : (NAMES[backend] ?? backend));
  const plan = planUsdPerMonth !== null ? `$${planUsdPerMonth} / mo` : backend === 'openrouter' ? 'Pay per use' : null;
  return (
    <div className="sm-pri" role="group" aria-label={name}>
      <span className="k">{position}</span>
      <ModelLogo backend={backend} model={model} small />
      <div className="grow">
        <div className="t">
          <span>{label}</span>
          {model && <span className="pill sm-route-class">{className(model)}</span>}
          {plan && <small>{plan}</small>}
          <span className="n">{leftPercent === null ? '?' : `${leftPercent}%`}</span>
        </div>
        <Allowance name={name} left={leftPercent} />
      </div>
    </div>
  );
}
