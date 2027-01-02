import { GlassButton } from '../../components/glass';
import { useFocusable } from '../../lib/input';

/** The focus of a button of the arena, for the keys and a controller. */
export function useArenaButtonFocus(focusable: boolean, forceFocus = false) {
  const { ref, focusSelf } = useFocusable({
    focusable,
    forceFocus,
    onEnterPress: () => {
      const button = ref.current as HTMLButtonElement | null;
      if (button && document.activeElement === button) button.click();
    },
  });
  return { ref, onFocus: () => focusable && focusSelf() };
}

/** Stands in for the mode switch while the arena could not close. */
export function ArenaCloseRetry({ disabled, onRetry }: { disabled: boolean; onRetry(): void }) {
  const focus = useArenaButtonFocus(!disabled, true);
  return (
    <GlassButton {...focus} disabled={disabled} onClick={onRetry}>
      Retry arena close
    </GlassButton>
  );
}
