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

export function playerForks(data: Forks): Forks {
  const live = data.publicLiveReleaseId;
  const forks = data.forks
    .filter((fork) => live && fork.publiclyVisible)
    .map((fork) => ({
      ...fork,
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
    offers: [],
    forks,
    history: data.history
      .filter((release) => release.id === live || visible.has(release.id))
      .map((release) => (release.id === live ? release : { id: release.id, version: release.version, live: false })),
  };
}

/** The API has already checked this player's grants; remove owner-only controls without hiding playable forks. */
export function authorizedPlayerForks(data: Forks): Forks {
  return {
    ...data,
    canManageForks: false,
    canOffer: false,
    forkReleaseId: null,
    offers: [],
    forks: data.forks.map((fork) => (fork.status === 'offered' ? { ...fork, status: 'open' } : fork)),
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
