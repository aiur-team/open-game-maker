import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { useFocusable } from '../../lib/input';

const COMPOSER_BUTTONS = 'button:is([part="attach"], [part="mic"], [part="voice"], [part="cancel"], [part="send"])';
type ComposerControl = HTMLButtonElement | HTMLTextAreaElement;

/** Register the pinned composer’s real controls with the editor’s spatial focus zone. */
export function EditorComposerFocus({
  composerRef,
  open,
}: {
  composerRef: RefObject<ComposerElement | null>;
  open: boolean;
}) {
  const [focusableControls, setFocusableControls] = useState<ComposerControl[]>([]);
  useEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;
    let mounted = true;
    let cleanup: (() => void) | undefined;
    function connect() {
      const shadow = composer?.shadowRoot;
      if (!mounted || !shadow) return;
      const shadowButtons = [...shadow.querySelectorAll<HTMLButtonElement>(COMPOSER_BUTTONS)];
      const input = shadow.querySelector('textarea');
      const update = () => {
        const slotted = composer.querySelectorAll<HTMLButtonElement>(
          'button:is([slot="editor-chat"], [slot="asset-send"])',
        );
        for (const button of slotted) observer.observe(button, { attributes: true, attributeFilter: ['disabled'] });
        const controls: ComposerControl[] = [...slotted, ...shadowButtons];
        if (input) controls.push(input);
        const visible = controls.filter(
          (control) =>
            !control.hidden &&
            !control.disabled &&
            getComputedStyle(control).display !== 'none' &&
            (!control.assignedSlot || getComputedStyle(control.assignedSlot).display !== 'none'),
        );
        setFocusableControls((previous) =>
          previous.length === visible.length && previous.every((control, index) => control === visible[index])
            ? previous
            : visible,
        );
      };
      const observer = new MutationObserver(update);
      observer.observe(shadow, {
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'disabled', 'readonly'],
      });
      observer.observe(composer, {
        childList: true,
        attributes: true,
        attributeFilter: ['data-recording', 'data-voice-live', 'data-voice-starting'],
      });
      update();
      cleanup = () => observer.disconnect();
    }
    if (composer.shadowRoot) connect();
    else void customElements.whenDefined(composer.localName).then(connect);
    return () => {
      mounted = false;
      cleanup?.();
    };
    // Opening or minimising the conversation swaps the slotted Chat orb.
  }, [composerRef, open]);

  return focusableControls.map((control) => (
    <SpatialControl key={control.getAttribute('part') ?? control.slot} control={control} />
  ));
}

function SpatialControl({ control }: { control: HTMLElement }) {
  const { ref, focusSelf } = useFocusable();
  useLayoutEffect(() => {
    ref.current = control;
  }, [control, ref]);
  useEffect(() => {
    const onFocus = () => focusSelf();
    const preserveNativeKeys = (event: KeyboardEvent) => {
      // The focused control handles Enter. Native arrows in the textarea move the caret.
      if (
        event.key === 'Enter' ||
        (control instanceof HTMLTextAreaElement && event.isTrusted && event.key.startsWith('Arrow'))
      ) {
        event.stopPropagation();
      }
    };
    control.addEventListener('focus', onFocus);
    control.addEventListener('keydown', preserveNativeKeys);
    const root = control.getRootNode();
    if ((root instanceof Document || root instanceof ShadowRoot) && root.activeElement === control) onFocus();
    return () => {
      control.removeEventListener('focus', onFocus);
      control.removeEventListener('keydown', preserveNativeKeys);
    };
  }, [control, focusSelf]);
  return null;
}
