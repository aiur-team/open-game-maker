/*
 * What each provider costs, as Settings > Budget shows it (AdminCosts.dc.html). The server half (readers, limits and the
 * stop itself) is #3721; until it answers `/admin/costs`, the page shows no costs and none of these controls.
 */
export type ProviderId =
  'agents' | 'openrouter' | 'elevenlabs' | 'netlify' | 'railway' | 'images' | 'cloudflare' | 'actions';
/** Who did it: the signed-in admin, the automatic stop at the limit, or another admin by name. */
export type CostActor = 'you' | 'limit' | (string & {});
export type CostEvent = { at: string; by: CostActor } & (
  { kind: 'limit'; fromUsd: number | null; toUsd: number | null } | { kind: 'stopped' | 'resumed' }
);
export type Cost = {
  /** Null when no reading has worked in this period. Never zero for "unknown". */
  spentUsd: number | null;
  forecastUsd: number | null;
  /** Null for a fixed price. */
  limitUsd: number | null;
  resetsAt: string;
  autoStop: boolean;
  stopped: { at: string; by: CostActor } | null;
  history: CostEvent[];
};
export type ProviderCost = Cost & {
  id: ProviderId;
  basis: 'fixed' | 'reported' | 'estimated';
  readAt: string | null;
  /** The last try, when it failed; the figures are then the ones from `readAt`. */
  failedAt: string | null;
  billUrl: string | null;
};
export type AdminCosts = { total: Cost & { estimatedUsd: number }; providers: ProviderCost[] };

type ProviderWords = {
  name: string;
  icon: string;
  stop: string;
  stops: string;
  /** The row's words once stopped. */
  off: string;
  /** A host keeps serving after a stop, so what still costs money is said and its own limit is linked. */
  hosting?: string;
  offPill?: string;
  still?: string;
};
/* The board's words and icons, copied. */
export const PROVIDERS: Record<ProviderId, ProviderWords> = {
  agents: {
    name: 'Agent plans',
    stop: 'Stop agents',
    off: 'Agents paused',
    icon: 'M7 8h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM12 8V4M9 14h.01M15 14h.01',
    stops: 'Agents and new builds',
  },
  openrouter: {
    name: 'OpenRouter',
    stop: 'Stop OpenRouter',
    off: 'Extra models paused',
    icon: 'M4 7h5l6 10h5M4 17h5l2-3M13 10l2-3h5M18 4l3 3-3 3M18 14l3 3-3 3',
    stops: 'Agents that run on OpenRouter',
  },
  elevenlabs: {
    name: 'ElevenLabs voice',
    stop: 'Stop voice',
    off: 'Voice paused',
    icon: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3',
    stops: 'Spoken chat and new voice lines',
  },
  netlify: {
    name: 'Netlify',
    stop: 'Stop deploys',
    off: 'App still up',
    offPill: 'Deploys stopped',
    hosting: 'Netlify',
    icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
    stops: 'New deploys of the app and the website',
    still: 'Visits still add to the bill. Only a limit at Netlify stops that.',
  },
  railway: {
    name: 'Railway',
    stop: 'Stop deploys',
    off: 'Server still up',
    offPill: 'Deploys stopped',
    hosting: 'Railway',
    icon: 'M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01',
    stops: 'New server deploys',
    still: 'The running server still adds to the bill. Only a limit at Railway stops that.',
  },
  images: {
    name: 'Image generation',
    stop: 'Stop images',
    off: 'New images paused',
    icon: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 4M15 9h.01',
    stops: 'New generated images',
  },
  cloudflare: {
    name: 'Cloudflare',
    stop: 'Stop uploads',
    off: 'Files still load',
    offPill: 'Uploads stopped',
    hosting: 'Cloudflare',
    icon: 'M7 18h10a4 4 0 0 0 .6-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z',
    stops: 'New uploads and deploys',
    still: 'Downloads still add to the bill. Only a limit at Cloudflare stops that.',
  },
  actions: {
    name: 'GitHub Actions',
    stop: 'Stop checks',
    off: 'Checks paused',
    icon: 'M6 3v12M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6M18 9c0 5-6 5-9 7',
    stops: 'Automatic checks, so finished work waits',
  },
};

export const money = (usd: number) => `$${usd.toFixed(2)}`;
export const whole = (usd: number) => `$${Math.round(usd)}`;
export const dayMonth = (at: string) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export function ago(at: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

/** "Fixed price", "Reported 22 min ago", "Estimated 5 min ago", or "Tried 25 min ago" when nothing could be read. */
export function readingText(provider: ProviderCost, now?: number): string {
  if (provider.basis === 'fixed') return 'Fixed price';
  const at = provider.spentUsd === null ? provider.failedAt : provider.readAt;
  if (!at) return 'No reading';
  const verb = provider.spentUsd === null ? 'Tried' : provider.basis === 'estimated' ? 'Estimated' : 'Reported';
  return `${verb} ${ago(at, now)}`;
}

const actor = (by: CostActor) => (by === 'you' ? 'you' : by === 'limit' ? 'itself' : by);

/** "Stopped by you, today 14:32". */
export function stoppedText({ at, by }: { at: string; by: CostActor }, now = Date.now()): string {
  const date = new Date(at);
  const today = date.toDateString() === new Date(now).toDateString();
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `Stopped by ${actor(by)}, ${today ? 'today' : dayMonth(at)} ${time}`;
}

export function historyText(event: CostEvent): { what: string; who: string } {
  const who = event.by === 'you' ? 'You' : event.by === 'limit' ? 'By itself' : event.by;
  const limit = (usd: number | null) => (usd === null ? 'none' : `$${usd}`);
  const what =
    event.kind === 'limit'
      ? `Limit ${limit(event.fromUsd)} to ${limit(event.toUsd)}`
      : event.kind === 'resumed'
        ? 'Turned back on'
        : event.by === 'limit'
          ? 'Stopped at the limit'
          : 'Stopped';
  return { what, who: `${who}, ${dayMonth(event.at)}` };
}

export const barLabel = (cost: Cost) =>
  `${money(cost.spentUsd ?? 0)} spent, ${whole(cost.forecastUsd ?? 0)} forecast, ${whole(cost.limitUsd ?? 0)} limit`;

export type CostFlag = {
  tone: 'wait' | 'fail' | 'you';
  icon: 'stopped' | 'over' | 'near' | 'unread' | 'old';
  word: string;
  detail: string;
};
export type CostRow = {
  provider: ProviderCost;
  words: ProviderWords;
  flag: CostFlag | null;
  bar: 'near' | 'over' | 'off' | undefined;
  over: boolean;
};

/** The rows, what needs a look first: stopped and over, near, unread, old, then the server's order. */
export function costRows({ total, providers }: AdminCosts): CostRow[] {
  const allStopped = total.stopped !== null;
  return providers
    .map((provider, at) => {
      const words = PROVIDERS[provider.id];
      const { spentUsd: spent, limitUsd: limit } = provider;
      const used = spent !== null && limit ? spent / limit : 0;
      const row = (rank: number, flag: CostFlag | null, bar?: CostRow['bar']) => ({
        rank,
        at,
        row: { provider, words, flag, bar, over: bar === 'over' } satisfies CostRow,
      });
      if (allStopped || provider.stopped) {
        const flag = { tone: 'wait', icon: 'stopped', word: words.offPill ?? 'Stopped', detail: words.off } as const;
        return row(allStopped ? 9 : 0, flag, 'off');
      }
      if (spent !== null && limit !== null && used >= 1) {
        const detail = `${money(spent - limit)} over`;
        return row(0, { tone: 'fail', icon: 'over', word: 'Over limit', detail }, 'over');
      }
      if (used >= 0.8) {
        const detail = `${Math.round(used * 100)}% used`;
        return row(1, { tone: 'you', icon: 'near', word: 'Near limit', detail }, 'near');
      }
      if (spent === null)
        return row(2, { tone: 'wait', icon: 'unread', word: 'No reading', detail: 'Not in the total' });
      if (provider.failedAt)
        return row(3, { tone: 'wait', icon: 'old', word: 'Old reading', detail: 'Last try failed' });
      return row(9, null);
    })
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(({ row }) => row);
}

/** How full the limit is, for the colour of a bar. */
export function limitBar({ spentUsd: spent, limitUsd: limit, stopped }: Cost): CostRow['bar'] {
  if (stopped) return 'off';
  const used = spent !== null && limit ? spent / limit : 0;
  return used >= 1 ? 'over' : used >= 0.8 ? 'near' : undefined;
}

/** "Forecast $568 · $41.70 of it estimated · Railway not counted". */
export function totalNote({ total, providers }: AdminCosts): string {
  const unread = providers.filter(({ spentUsd }) => spentUsd === null).map(({ id }) => PROVIDERS[id].name);
  return [
    `Forecast ${total.forecastUsd === null ? 'unknown' : whole(total.forecastUsd)}`,
    total.estimatedUsd > 0 && `${money(total.estimatedUsd)} of it estimated`,
    unread.length && `${unread.join(', ')} not counted`,
  ]
    .filter(Boolean)
    .join(' · ');
}
