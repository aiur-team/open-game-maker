import type { ExternalSession } from './boot-session.js';
import type { createExternalInput } from './input.js';

/** Keep a held key neutral across a pause, and suppress input during a save restore and keys that type into the game. */
export function installKeyboardGuard<D>(
  session: ExternalSession<D>,
  input: ReturnType<typeof createExternalInput>,
  canvas: { current?: HTMLCanvasElement },
) {
  const { adapter, manifest } = session;
  const heldKeys = new Map<string, string>();
  const blockedKeys = new Set<string>();
  const actionRoot = (action: string) =>
    Object.hasOwn(manifest.inputs.actions, action) ? action : action.replace(/\.(up|down|left|right)$/u, '');
  const release = session.release;
  session.release = () => {
    if (adapter.input.retainReleasedUntilNeutral) {
      for (const code of heldKeys.keys()) blockedKeys.add(code);
      canvas.current?.dispatchEvent(new Event('blur'));
    }
    release();
  };
  return {
    blur() {
      if (!adapter.input.retainReleasedUntilNeutral) return;
      const roots = new Set([...heldKeys.values()].map(actionRoot));
      for (const code of heldKeys.keys()) blockedKeys.add(code);
      heldKeys.clear();
      for (const root of roots) input.rearmKeyboardAction(root);
    },
    accept(event: KeyboardEvent, action: string | undefined): boolean {
      if (session.restoring && event.type === 'keydown' && event.target === canvas.current && action) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return false;
      }
      if (event.type === 'keydown' && event.target === canvas.current && adapter.input.types?.(event)) return false;
      if (adapter.input.retainReleasedUntilNeutral && event.type === 'keyup') {
        const heldAction = heldKeys.get(event.code);
        heldKeys.delete(event.code);
        blockedKeys.delete(event.code);
        if (heldAction) {
          const root = actionRoot(heldAction);
          input.observeKeyboardAction(
            root,
            [...heldKeys.values()].some((held) => actionRoot(held) === root),
          );
        }
      } else if (
        adapter.input.retainReleasedUntilNeutral &&
        event.type === 'keydown' &&
        event.target === canvas.current &&
        action
      ) {
        if ((event.ctrlKey || event.altKey || event.metaKey) && !/^(Control|Alt|Meta)(Left|Right)$/u.test(event.code))
          return true;
        if (event.repeat && !heldKeys.has(event.code) && !blockedKeys.has(event.code)) return true;
        if (blockedKeys.has(event.code)) {
          if (event.repeat) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return false;
          }
          blockedKeys.delete(event.code);
          const root = actionRoot(action);
          if (![...heldKeys.entries()].some(([code, held]) => code !== event.code && actionRoot(held) === root))
            input.rearmKeyboardAction(root);
        }
        heldKeys.set(event.code, action);
        input.observeKeyboardAction(actionRoot(action), true);
      }
      if (session.restoring && event.target === canvas.current && action) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return false;
      }
      return true;
    },
  };
}
