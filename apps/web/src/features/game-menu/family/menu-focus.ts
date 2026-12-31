import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

export function moveMenuFocus(event: KeyboardEvent | ReactKeyboardEvent<HTMLElement>, trapTab = false) {
  const menu = event.currentTarget;
  if (event.defaultPrevented || !(menu instanceof HTMLElement)) return;
  const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
  const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
  const active = document.activeElement;
  const sideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
  const picker = active instanceof HTMLSelectElement;
  // Left and right belong to a slider or a picker (the controller's handler on the document moves it); up and down
  // leave it. On a real keyboard every arrow is the picker's own.
  if (sideways && !event.isTrusted && picker) return;
  if (sideways && active instanceof HTMLInputElement && active.type === 'range') return;
  // The global spatial navigator would cancel native activation and scrolling in these menus.
  if (event.key === 'Enter' || forward || backward) event.stopPropagation();
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const tab = trapTab && event.key === 'Tab';
  if (!forward && !backward && !tab) return;
  if (picker && !tab && event.isTrusted) return;

  const buttonsAndLinks = `button:not(:disabled, [aria-disabled="true"]), a[href], ${tab ? 'input:not(:disabled), select:not(:disabled), textarea' : 'select:not(:disabled), input[type="range"]'}:not(:disabled)`;
  const selector = tab ? `${buttonsAndLinks}, [tabindex="0"]:not(:disabled, [aria-disabled="true"])` : buttonsAndLinks;
  // Up and down go from row to row. A control beside another one is part of its row.
  const vertical = event.key === 'ArrowDown' || event.key === 'ArrowUp';
  const isBeside = (control: Element | null) => vertical && control?.hasAttribute('data-beside') === true;
  const controls = [...menu.querySelectorAll<HTMLElement>(selector)].filter(
    (control) => !control.closest('[hidden]') && !isBeside(control),
  );
  const from = isBeside(active) ? active?.previousElementSibling : active;
  const current = controls.findIndex((control) => control === from);
  const resume = controls.findIndex((control) => control.dataset.part === 'resume');
  const leave = controls.findIndex((control) => control.dataset.part === 'leave');
  if (resume >= 0 && leave === resume + 1 && controls[resume]?.parentElement === controls[leave]?.parentElement) {
    const target =
      event.key === 'ArrowDown' && current === resume
        ? leave + 1
        : event.key === 'ArrowUp' && current === leave + 1
          ? resume
          : -1;
    if (target >= 0 && controls[target]) {
      event.preventDefault();
      controls[target].focus();
      return;
    }
  }
  const step = forward || (tab && !event.shiftKey) ? 1 : -1;
  const next = current === -1 ? (step === 1 ? 0 : controls.length - 1) : current + step;
  if (!controls.length || (current === -1 && !tab) || (tab && current >= 0 && next >= 0 && next < controls.length))
    return;
  event.preventDefault();
  controls[(next + controls.length) % controls.length]?.focus();
}

const TAB_STOPS =
  'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Tab goes round inside an open menu. `whenLost` listens on the page too: after a press on an empty place no control has
 * the keyboard, and Tab would go on to what lies behind the menu.
 */
export function keepTabInside(container: HTMLElement, whenLost = false): () => void {
  const trapTab = (event: Event) => {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Tab' || event.defaultPrevented) return;
    const active = document.activeElement;
    const inside = container.contains(active);
    if (whenLost && !inside && active !== document.body) return;
    const elements = [...container.querySelectorAll<HTMLElement>(TAB_STOPS)].filter(
      (element) => !element.closest('[hidden], [inert]') && element.getClientRects().length > 0,
    );
    const first = elements[0];
    const last = elements.at(-1);
    if (!first || !last) return;
    if (!inside || (event.shiftKey ? active === first : active === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };
  const target = whenLost ? document : container;
  target.addEventListener('keydown', trapTab);
  return () => target.removeEventListener('keydown', trapTab);
}

/** An open menu keeps Tab, wherever the keyboard was, and hears every key pressed in it. */
export function holdMenuKeys(shade: HTMLElement, onKey?: (event: KeyboardEvent) => void): () => void {
  const release = keepTabInside(shade, true);
  if (onKey) shade.addEventListener('keydown', onKey);
  return () => {
    release();
    if (onKey) shade.removeEventListener('keydown', onKey);
  };
}

/** Puts the keyboard on a menu page's first control. `quiet` shows the focus ring only once a key is pressed. */
export function focusMenuControl(target: HTMLElement | null, quiet: boolean): (() => void) | undefined {
  if (!target) return;
  if (!quiet) {
    target.focus();
    return;
  }
  target.dataset.programmaticFocus = 'true';
  const revealFocus = () => delete target.dataset.programmaticFocus;
  document.addEventListener('keydown', revealFocus);
  target.addEventListener('blur', revealFocus);
  target.focus();
  return () => {
    revealFocus();
    document.removeEventListener('keydown', revealFocus);
    target.removeEventListener('blur', revealFocus);
  };
}
