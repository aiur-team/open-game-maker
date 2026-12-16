import type { LockEntry } from '@ogm/contracts';

export type DerivativeSource = Pick<LockEntry, 'id' | 'license' | 'rights' | 'derived_from' | 'meta'>;

const redistribution = ['none', 'in-build', 'free'] as const;

export function rightsEscalate(before: DerivativeSource, after: DerivativeSource): boolean {
  return (
    (before.rights.audience === 'private' && after.rights.audience === 'public') ||
    redistribution.indexOf(after.rights.redistribution) > redistribution.indexOf(before.rights.redistribution) ||
    after.rights.uses.some((use) => !before.rights.uses.includes(use)) ||
    (before.rights.attribution !== null && before.rights.attribution !== after.rights.attribution)
  );
}

function derivativeRightsEscalate(before: DerivativeSource, after: DerivativeSource): boolean {
  const withoutAttribution = { ...before, rights: { ...before.rights, attribution: null } };
  const required = before.rights.attribution;
  const attribution = after.rights.attribution;
  const credited =
    required === null ||
    (attribution !== null &&
      (attribution === required ||
        attribution.startsWith(`${required}; `) ||
        attribution.endsWith(`; ${required}`) ||
        attribution.includes(`; ${required}; `)));
  return rightsEscalate(withoutAttribution, after) || !credited;
}

export function derivativeSourceIds(entry: DerivativeSource): string[] {
  return [...new Set([...(entry.derived_from ?? []), ...(entry.meta?.generated?.derived_from ?? [])])];
}

/** Compare every vendored derivative with each known ancestor; unknown or cyclic lineage is refused. */
export function derivativeFailures(
  entries: LockEntry[],
  prior: LockEntry[] = [],
  verified: ReadonlyMap<string, DerivativeSource> = new Map(),
): Array<{ entry: LockEntry; detail: string }> {
  const current = new Map(entries.map((entry) => [entry.id, entry]));
  const previous = new Map(prior.map((entry) => [entry.id, entry]));
  const failures: Array<{ entry: LockEntry; detail: string }> = [];
  for (const entry of entries.filter((asset) => (asset.source ?? 'vendored') === 'vendored')) {
    const visited = new Map<string, string>();
    const visit = (id: string, active: Set<string>): string | undefined => {
      if (active.has(id)) {
        failures.push({ entry, detail: `source rights cannot be verified: cyclic provenance at ${id}` });
        return;
      }
      if (visited.has(id)) return visited.get(id);
      if (/^t[12]:/.test(id) && !verified.has(id)) {
        failures.push({ entry, detail: `source rights cannot be verified for ${id}` });
        return;
      }
      const sources = [current.get(id), previous.get(id), verified.get(id)].filter(
        (source): source is DerivativeSource => source !== undefined,
      );
      if (sources.length === 0) {
        failures.push({ entry, detail: `source rights cannot be verified for ${id}` });
        return;
      }
      const authoritative = verified.get(id) ?? current.get(id) ?? previous.get(id)!;
      visited.set(id, authoritative.license);
      const next = new Set(active).add(id);
      for (const source of sources) {
        if (source.license !== authoritative.license || derivativeRightsEscalate(source, entry)) {
          failures.push({ entry, detail: `derivative exceeds source rights or changes the licence of ${id}` });
        }
        if (source.license === 'CC-BY-ND-4.0') {
          failures.push({ entry, detail: `source rights prohibit derivatives of ${id}` });
        }
        for (const ancestor of derivativeSourceIds(source)) visit(ancestor, next);
      }
      return authoritative.license;
    };
    const licenses = new Set(
      derivativeSourceIds(entry)
        .map((id) => visit(id, new Set([entry.id])))
        .filter((license): license is string => license !== undefined),
    );
    if (licenses.size > 0) {
      const expected = licenses.size === 1 ? [...licenses][0] : 'LicenseRef-derived';
      if (entry.license !== expected) failures.push({ entry, detail: 'derivative licence does not match its sources' });
    }
  }
  return failures;
}
