/** A step inside the Versions window. Without one the window shows its list. */
export type VersionsStep =
  | { kind: 'publish' }
  | { kind: 'rollback'; release: string }
  /** `source` starts a merge; `plan` is one that was started. */
  | { kind: 'merge'; target: string; source?: string; plan?: string };

/** What the window opens on: a step, or the list with one row open. */
export type VersionsView = {
  step?: VersionsStep;
  /** `main`, or `earlier` for the newest version that can be gone back to. */
  row?: 'main' | 'earlier';
  /** The version whose row is open. */
  version?: string;
};

const STEP_KEYS = ['step', 'open', 'release', 'source', 'target', 'plan'];

export function viewFrom(query: URLSearchParams): VersionsView {
  const read = (key: string) => query.get(key) || undefined;
  const version = read('v');
  const open = read('open');
  const row = open === 'main' || open === 'earlier' ? open : undefined;
  const step = read('step');
  const release = read('release');
  const target = read('target');
  if (step === 'publish') return { step: { kind: 'publish' }, row: 'main', version };
  if (step === 'rollback' && release) return { step: { kind: 'rollback', release }, version };
  if (step === 'merge' && target) {
    const [source, plan] = [read('source'), read('plan')];
    if (source || plan) return { step: { kind: 'merge', target, source, plan }, version };
  }
  return { row, version };
}

/** The same query with this step in it, so that a reload comes back to it. */
export function withStep(query: URLSearchParams, step: VersionsStep | undefined): URLSearchParams {
  const next = new URLSearchParams(query);
  for (const key of STEP_KEYS) next.delete(key);
  if (!step) return next;
  const { kind, ...fields } = step;
  next.set('step', kind);
  for (const [key, value] of Object.entries(fields)) if (value) next.set(key, value);
  return next;
}

/** Where the old Releases page's addresses lead. */
export function releasesView(old: URLSearchParams): URLSearchParams {
  const next = withStep(old, old.get('action') === 'publish' ? { kind: 'publish' } : undefined);
  next.delete('action');
  if (!next.has('step')) next.set('open', old.get('action') === 'rollback' ? 'earlier' : 'main');
  return next;
}

/** Where the old merge page's addresses lead. */
export function mergeView(old: URLSearchParams, plan: string | undefined): URLSearchParams {
  const target = old.get('target');
  const source = old.get('source') ?? undefined;
  return withStep(old, target && (plan || source) ? { kind: 'merge', target, source, plan } : undefined);
}
