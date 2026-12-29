export type ForkOffer = {
  id: string;
  title: string;
  from: { id: string; title: string };
  creatorName: string;
  estimateSummary?: string | null;
  features?: Array<{ text: string; version: string; description?: string }>;
  baseReleaseId?: string | null;
  baseVersion?: string | null;
};
export type ForkNode = {
  id: string;
  title: string;
  creatorName: string;
  published: boolean;
  baseReleaseId: string | null;
  baseVersion: string | null;
  versionsAhead: number | null;
  features: Array<{ text: string; version: string; description?: string }>;
  featuresComplete?: boolean;
  featuresScope?: 'latest' | 'history';
  publisherView?: Pick<ForkNode, 'versionsAhead' | 'features' | 'featuresComplete' | 'featuresScope'>;
  status: 'open' | 'offered' | 'merged';
  mergedIntoReleaseId: string | null;
  canPlay: boolean;
  publiclyVisible?: boolean;
};
export type ForkHistory = { id: string; version: string; live: boolean; summary?: string };
export type Forks = {
  gameTitle?: string;
  publicLiveReleaseId?: string | null;
  forkedFrom: { id: string; title: string } | null;
  forkReleaseId: string | null;
  /** Why the viewer cannot fork the game now; older API deployments leave it out. */
  forkRefusal?: string | null;
  /** What the game's author says about copies, when that is the reason. */
  forkTerms?: string | null;
  canOffer: boolean;
  canManageForks: boolean;
  history: ForkHistory[];
  forks: ForkNode[];
  offers: ForkOffer[];
};

/** Older API deployments do not yet include lineage fields. */
export function normalizeForks(data: Forks): Forks {
  return {
    ...data,
    history: data.history ?? [],
    canManageForks: data.canManageForks ?? data.offers.length > 0,
    forks: data.forks.map((fork) => ({
      ...fork,
      canPlay: fork.canPlay ?? true,
      baseReleaseId: fork.baseReleaseId ?? null,
      baseVersion: fork.baseVersion ?? null,
      versionsAhead: fork.versionsAhead ?? null,
      features: fork.features ?? [],
      status: fork.status ?? (data.offers.some((offer) => offer.from.id === fork.id) ? 'offered' : 'open'),
      mergedIntoReleaseId: fork.mergedIntoReleaseId ?? null,
    })),
  };
}

function withoutPublisherView(fork: ForkNode): ForkNode {
  const result = { ...fork };
  delete result.publisherView;
  return result;
}

export function playerForks(data: Forks): Forks {
  const live = data.publicLiveReleaseId;
  const forks = data.forks
    .filter((fork) => live && fork.publiclyVisible)
    .map((fork) => ({
      ...withoutPublisherView(fork),
      baseReleaseId: null,
      baseVersion: null,
      ...(fork.status === 'merged' && fork.mergedIntoReleaseId && fork.mergedIntoReleaseId === live
        ? {}
        : { status: 'open' as const, mergedIntoReleaseId: null }),
    }));
  const visible = new Set(forks.flatMap((fork) => [fork.baseReleaseId, fork.mergedIntoReleaseId]));
  return {
    ...data,
    forkedFrom: null,
    canManageForks: false,
    canOffer: false,
    forkReleaseId: null,
    forkRefusal: null,
    forkTerms: null,
    offers: [],
    forks,
    history: data.history
      .filter((release) => release.id === live || visible.has(release.id))
      .map((release) => (release.id === live ? release : { id: release.id, version: release.version, live: false })),
  };
}

/** Publisher-only history is additive, so older clients still receive player-visible fields. */
export function publisherForks(data: Forks): Forks {
  return {
    ...data,
    forks: data.forks.map(({ publisherView, ...fork }) => ({ ...fork, ...publisherView })),
  };
}

/** The API has already checked this player's grants; remove owner-only controls without hiding playable forks. */
export function authorizedPlayerForks(data: Forks): Forks {
  return {
    ...data,
    canManageForks: false,
    canOffer: false,
    forkReleaseId: null,
    forkRefusal: null,
    forkTerms: null,
    offers: [],
    forks: data.forks
      .map(withoutPublisherView)
      .map((fork) => (fork.status === 'offered' ? { ...fork, status: 'open' } : fork)),
  };
}

export function forkNodes(data: Forks): ForkNode[] {
  const forks = [...data.forks];
  for (const offer of data.offers) {
    if (forks.some((fork) => fork.id === offer.from.id)) continue;
    forks.push({
      id: offer.from.id,
      title: offer.from.title,
      creatorName: offer.creatorName,
      published: false,
      baseReleaseId: offer.baseReleaseId ?? null,
      baseVersion: offer.baseVersion ?? null,
      versionsAhead: null,
      features: [],
      status: 'offered',
      mergedIntoReleaseId: null,
      canPlay: false,
    });
  }
  return forks;
}

export const STATUS = { offered: 'Offered', merged: 'Merged', open: 'Open' } as const;

/** "Sam · from v8 · 2 versions ahead", or "· merged into v7" once merged (ForksTree.dc.html). */
export function forkLine(fork: ForkNode, version: ReadonlyMap<string, string>): string {
  const merged = fork.mergedIntoReleaseId ? version.get(fork.mergedIntoReleaseId) : undefined;
  const ahead =
    fork.status === 'merged' && merged
      ? ` · merged into v${merged}`
      : fork.versionsAhead === null
        ? ''
        : ` · ${fork.versionsAhead} ${fork.versionsAhead === 1 ? 'version' : 'versions'} ahead`;
  return `${fork.creatorName} · ${fork.baseVersion ? `from v${fork.baseVersion}` : 'base version unavailable'}${ahead}`;
}
