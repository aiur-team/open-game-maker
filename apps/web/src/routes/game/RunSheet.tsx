import { useEffect, useRef, type ComponentProps } from 'react';

import { MenuPanel } from '../../features/game-menu/family/MenuPanel';
import { holdMenuKeys } from '../../features/game-menu/family/menu-focus';
import { RunOptionsPage } from '../../features/game-menu/family/SettingsPages';

/** The sheet a game opens before a run (`host.runOptions`). It starts on Play and keeps Tab. */
export function RunSheet({
  title,
  onCancel,
  ...page
}: Omit<ComponentProps<typeof RunOptionsPage>, 'playRef'> & { title: string; onCancel(): void }) {
  const shade = useRef<HTMLDivElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    play.current?.focus();
    return shade.current ? holdMenuKeys(shade.current) : undefined;
  }, []);
  return (
    <div ref={shade} className="platform-pause-shade mf mf-shade" data-gm-overlay-allowed data-gamepad-escape-target>
      <MenuPanel
        className="platform-pause-dialog"
        label={title}
        title={title}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.defaultPrevented) return;
          event.preventDefault();
          onCancel();
        }}
      >
        <RunOptionsPage {...page} playRef={play} />
      </MenuPanel>
    </div>
  );
}
