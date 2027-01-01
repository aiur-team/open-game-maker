import { useEffect, type RefObject } from 'react';

const studioMenu = '[aria-controls~="studio-menu-panel"]';
const openOverlay = `dialog[open], [aria-modal="true"], ${studioMenu}[aria-expanded="true"]`;
const focusable = 'a[href], button, input:not([type="hidden"]), select, textarea';
const editable = 'input, select, textarea, [contenteditable="true"]';

/** Handles controller navigation in a screen that follows DOM focus order. */
export function useControllerNavigation(root: RefObject<HTMLElement | null>, enabled: boolean, onBack?: () => void) {
  useEffect(() => {
    if (!enabled) return;

    function targetInScope(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      const page = root.current;
      const target = event.target;
      if (!page || !(target instanceof HTMLElement)) return;
      const inside = page.contains(target);
      if (!inside && target !== document.body && !target.matches(`${studioMenu}[aria-expanded="false"]`)) return;
      if (Array.from(document.querySelectorAll(openOverlay)).some((overlay) => !overlay.closest('[hidden], [inert]')))
        return;
      return { page, inside, target };
    }

    function onDirectionOrConfirm(event: KeyboardEvent) {
      const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
      const backward = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
      const confirm = event.key === 'Enter';
      if (!confirm && !forward && !backward) return;
      const scope = targetInScope(event);
      if (!scope) return;
      const { page, inside, target } = scope;

      // Keep the spatial listener from consuming activation or native editing keys.
      if (confirm || event.isTrusted) {
        if (inside && target.matches(confirm ? focusable : editable)) event.stopPropagation();
        return;
      }

      const sideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      if (target instanceof HTMLSelectElement && sideways) {
        event.preventDefault();
        event.stopPropagation();
        const options = Array.from(target.options).filter((option) => !option.matches(':disabled'));
        const current = options.findIndex((option) => option.selected);
        const next = options[current + (forward ? 1 : -1)];
        if (next) {
          target.value = next.value;
          target.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }

      if (target instanceof HTMLInputElement && target.type === 'range' && sideways) {
        event.preventDefault();
        event.stopPropagation();
        if (forward) target.stepUp();
        else target.stepDown();
        target.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }

      const controls = Array.from(page.querySelectorAll<HTMLElement>(focusable)).filter(
        (control) => control.tabIndex >= 0 && !control.closest(':disabled, [aria-disabled="true"], [hidden], [inert]'),
      );
      const direction = forward ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING;
      const next = inside
        ? (forward ? controls : controls.reverse()).find(
            (control) => target.compareDocumentPosition(control) & direction,
          )
        : controls[0];
      if (next) {
        event.preventDefault();
        event.stopPropagation();
        next.focus();
      }
    }

    function onEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.repeat || !onBack) return;
      const scope = targetInScope(event);
      if (!scope) return;
      // Native Escape can dismiss a picker or cancel text editing.
      if (event.isTrusted && scope.target.closest(editable)) return;
      event.preventDefault();
      onBack();
    }

    document.addEventListener('keydown', onDirectionOrConfirm);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('keydown', onDirectionOrConfirm);
      window.removeEventListener('keydown', onEscape);
    };
  }, [enabled, onBack, root]);
}
