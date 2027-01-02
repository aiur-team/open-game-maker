import { useEffect, type RefObject } from 'react';

const studioMenu = '[aria-controls~="studio-menu-panel"]';
const openOverlay = `dialog[open], [aria-modal="true"], ${studioMenu}[aria-expanded="true"]`;
const editable = 'input, select, textarea, [contenteditable="true"]';

/** Back for a whole page, by Escape or a controller. Where the arrows take the focus is for controller-focus.ts alone. */
export function useControllerBack(root: RefObject<HTMLElement | null>, enabled: boolean, onBack: () => void) {
  useEffect(() => {
    if (!enabled) return;

    function onEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || event.isComposing) return;
      const page = root.current;
      const target = event.target;
      if (!page || !(target instanceof HTMLElement)) return;
      if (!page.contains(target) && target !== document.body && !target.matches(`${studioMenu}[aria-expanded="false"]`))
        return;
      if (Array.from(document.querySelectorAll(openOverlay)).some((overlay) => !overlay.closest('[hidden], [inert]')))
        return;
      // Native Escape can dismiss a picker or cancel text editing.
      if (event.isTrusted && target.closest(editable)) return;
      event.preventDefault();
      onBack();
    }

    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [enabled, onBack, root]);
}
