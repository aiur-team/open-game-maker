import type { Patch } from '@ogm/contracts/bridge';
import type { GameModule } from '@ogm/contracts/game';

type StoredDesign = { doc: unknown; patches: Patch[] };
type Container = Record<string, unknown>;

const isContainer = (value: unknown): value is Container => typeof value === 'object' && value !== null;

function pointerPath(pointer: string): string[] {
  return pointer
    .split('/')
    .slice(1)
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
}

/** Sets the value at `path`. A parent the design lacks starts as the game's default there, so its siblings stay whole. */
function setAt(doc: Container, path: string[], value: unknown, defaults: () => unknown): void {
  let node = doc;
  path.slice(0, -1).forEach((key, depth) => {
    if (!isContainer(node[key])) {
      const parent = path
        .slice(0, depth + 1)
        .reduce<unknown>((at, part) => (isContainer(at) ? at[part] : undefined), defaults());
      node[key] = isContainer(parent) ? structuredClone(parent) : {};
    }
    node = node[key] as Container;
  });
  node[path.at(-1)!] = value;
}

/**
 * The stored design as its game reads it. The transaction log, the API and the editor keep a global control's value
 * under the control's id, `globals["tuning.startfloor"]`. The game reads it at the path the control declares, such as
 * `/globals/tuning/startFloor`. A value that is no longer stored is left out, so the game's default applies again.
 */
export function designAtControlPaths<D, S>(
  { controls, designSchema }: Pick<GameModule<D, S>, 'controls' | 'designSchema'>,
  { doc, patches }: StoredDesign,
): StoredDesign {
  const paths = new Map(
    controls
      .filter(({ id, scope, path }) => scope === 'global' && path !== `/globals/${id}`)
      .map(({ id, path }) => [id, pointerPath(path)]),
  );
  const moved = patches.map((patch) => {
    const [root, id, ...rest] = patch.path;
    const path = root === 'globals' ? paths.get(String(id)) : undefined;
    return path ? { ...patch, path: [...path, ...rest] } : patch;
  });
  const globals = isContainer(doc) && isContainer(doc.globals) ? doc.globals : {};
  const stored = [...paths].filter(([id]) => Object.hasOwn(globals, id));
  if (!stored.length) return { doc, patches: moved };

  const next = structuredClone(doc) as Container & { globals: Container };
  /* Every value comes out before one goes in: a control's path may start at another control's id. */
  for (const [id] of stored) delete next.globals[id];
  for (const [id, path] of stored) setAt(next, path, structuredClone(globals[id]), () => designSchema.parse({}));
  return { doc: next, patches: moved };
}
