import { isDeepStrictEqual } from 'node:util';
import { parseDocument } from 'yaml';

import type { InstanceCorePin } from './instance-template.js';

/** Match core-use.sh: add immutable version-keyed overrides for a newly vendored core set. */
export function instanceCoreOverrides(
  workspaceText: string,
  lockText: string,
  pin: InstanceCorePin,
): { workspace: string; lock: string } {
  const workspace = parseDocument(workspaceText);
  const lock = parseDocument(lockText);
  if (workspace.errors.length || lock.errors.length) throw new Error('invalid instance workspace or lockfile');
  const workspaceConfig = workspace.toJS({ maxAliasCount: 0 });
  const lockConfig = lock.toJS({ maxAliasCount: 0 });
  if (!isDeepStrictEqual(workspaceConfig.overrides ?? {}, lockConfig.overrides ?? {})) {
    throw new Error('instance workspace overrides do not match its lockfile');
  }
  let changed = false;
  for (const [name, pkg] of Object.entries(pin.packages)) {
    const key = `${name}@${pkg.version}`;
    const specifier = `file:${pkg.file}`;
    const existing = workspace.getIn(['overrides', key]);
    if (existing === specifier) continue;
    if (existing !== undefined) throw new Error('instance core override does not match its pin');
    workspace.setIn(['overrides', key], specifier);
    lock.setIn(['overrides', key], specifier);
    changed = true;
  }
  return changed
    ? { workspace: workspace.toString(), lock: lock.toString() }
    : { workspace: workspaceText, lock: lockText };
}
