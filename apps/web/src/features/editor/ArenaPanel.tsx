import { useEffect, useRef, type ComponentProps } from 'react';

import { GlassButton, GlassPlayIcon } from '../../components/glass';
import { GlassDevControlGroup } from '../../components/glass/GlassDevPanel';
import { useFocusable } from '../../lib/input';
import type { ArenaControls, Enemy } from './arena';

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

function ArenaButton({ disabled, ...props }: ComponentProps<typeof GlassButton>) {
  const focus = useArenaButtonFocus(!disabled);
  return <GlassButton {...props} {...focus} disabled={disabled} />;
}

export function ArenaPanel({
  enemies,
  arena,
  disabled,
}: {
  enemies: readonly Enemy[];
  arena: ArenaControls;
  disabled: boolean;
}) {
  const resetDisabled = disabled || !arena.active || arena.pending > 0 || arena.recoveryRequired;
  const resetFocus = useArenaButtonFocus(!resetDisabled);
  const resetButton = resetFocus.ref;
  const wasPlaying = useRef(arena.playing);
  useEffect(() => {
    const button = resetButton.current;
    if (wasPlaying.current && !arena.playing && arena.active && button && !button.closest('[hidden], [inert]'))
      button.focus();
    wasPlaying.current = arena.playing;
  }, [arena.active, arena.playing, resetButton]);
  return (
    <>
      {arena.error ? <p role="alert">{arena.error}</p> : null}
      <GlassDevControlGroup label="Enemies">
        {enemies.map((enemy) => (
          <ArenaButton
            key={enemy.id}
            size="sm"
            disabled={disabled || !arena.available || arena.playing || arena.recoveryRequired}
            aria-pressed={arena.selected === enemy.id}
            onClick={() => arena.select(enemy)}
          >
            {enemy.label}
          </ArenaButton>
        ))}
      </GlassDevControlGroup>
      {arena.layout.map((entry) => (
        <ArenaButton
          key={entry.id}
          size="sm"
          disabled={disabled || !arena.available || arena.playing || arena.recoveryRequired}
          onClick={() => arena.remove(entry.id)}
        >
          Remove {enemies.find((enemy) => enemy.id === entry.enemy)?.label ?? entry.enemy} (
          {entry.position.map((n) => Number(n.toFixed(2))).join(', ')})
        </ArenaButton>
      ))}
      <GlassDevControlGroup label="Arena playtest" showLabel={false}>
        <ArenaButton
          size="sm"
          disabled={
            disabled ||
            !arena.available ||
            arena.playing ||
            !arena.active ||
            arena.pending > 0 ||
            arena.recoveryRequired
          }
          aria-label="Play"
          onClick={() => arena.play()}
        >
          <GlassPlayIcon />
        </ArenaButton>
        <GlassButton {...resetFocus} size="sm" disabled={resetDisabled} onClick={arena.reset}>
          Reset
        </GlassButton>
      </GlassDevControlGroup>
    </>
  );
}
