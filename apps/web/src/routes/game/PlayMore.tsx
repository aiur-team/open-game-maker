import type { ReactNode } from 'react';

import { playerExtras, useOptionalGameMenu } from '../../app/GameMenu';
import { Icon } from '../../components/Icon';
import { MENU_LOOKS, MenuRow } from '../../features/game-menu/family/MenuRow';

export type PlayMorePage<Page> = { page: Page; title: string; icon: string; color: string; shown: boolean };

export const ACCESSIBILITY_PAGE = {
  page: 'a11y',
  title: 'Accessibility',
  icon: 'solo',
  color: 'var(--aqua-b)',
  shown: true,
} as const;

/** What a page is called; undefined for the menu's root. */
export const pageTitle = <Page extends string>(pages: readonly PlayMorePage<Page>[], page: Page): string | undefined =>
  page === 'more' ? 'More' : pages.find((item) => item.page === page)?.title;

/**
 * More of the play menu (GameMore.dc.html), while the game loads and while it runs. Join and Invite belong to the room;
 * StudioMenu puts them into `onMoreHost`, so a room that is being made stays alive when the menu closes.
 */
export function PlayMore<Page extends string>({
  pages,
  playerOnly,
  onPage,
  onMoreHost,
  children,
}: {
  pages: readonly PlayMorePage<Page>[];
  playerOnly?: boolean;
  onPage(page: Page): void;
  onMoreHost?(host: HTMLElement | null): void;
  children?: ReactNode;
}) {
  const controls = useOptionalGameMenu()?.controls;
  const share = controls?.actions.find((action) => action.id === 'snapshot');
  return (
    <>
      <div className="mf-rows">
        {share ? (
          <MenuRow
            {...MENU_LOOKS.snapshot}
            className="mf-row"
            label={share.label}
            disabled={share.disabled}
            onClick={share.onSelect}
          />
        ) : null}
        {pages
          .filter((item) => item.shown)
          .map(({ page, title, icon, color }) => (
            <MenuRow key={page} className="mf-row" icon={icon} color={color} label={title} onClick={() => onPage(page)}>
              <Icon name="caretRight" />
            </MenuRow>
          ))}
      </div>
      {(playerOnly ? playerExtras(controls?.extras) : controls?.extras)?.length ? (
        <div ref={onMoreHost} className="pause-more-host" />
      ) : null}
      {children}
    </>
  );
}
