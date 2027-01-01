import type { ReactNode } from 'react';

import { type AppRole, APP_ROLES } from '../../lib/api/view-as';

export type SettingsTab = 'account' | 'display' | 'agents' | 'budget' | 'people' | 'tools';

const icon = (drawing: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {drawing}
  </svg>
);

/** Every settings page, in the one order all sizes use, with the lowest role that sees it. The server decides the rest. */
const TABS: { id: SettingsTab; label: string; from: AppRole; icon: ReactNode }[] = [
  {
    id: 'account',
    label: 'Account',
    from: 'player',
    icon: icon(
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7" />
      </>,
    ),
  },
  {
    id: 'display',
    label: 'Display',
    from: 'player',
    icon: icon(
      <>
        <rect x="3" y="4" width="18" height="13" rx="2.5" />
        <path d="M9 21h6M12 17v4" />
      </>,
    ),
  },
  {
    id: 'agents',
    label: 'Agents',
    from: 'creator',
    icon: icon(
      <>
        <rect x="4" y="8" width="16" height="12" rx="3" />
        <path d="M12 8V4M9 14h.01M15 14h.01" />
      </>,
    ),
  },
  { id: 'budget', label: 'Budget', from: 'creator', icon: icon(<path d="M13 2L4 14h7l-1 8 9-12h-7z" />) },
  {
    id: 'people',
    label: 'People',
    from: 'admin',
    icon: icon(
      <>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20c0-3.8 2.8-6 6.5-6s6.5 2.2 6.5 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.4c2.2.8 3.5 2.7 3.5 5.6" />
      </>,
    ),
  },
  {
    id: 'tools',
    label: 'Tools',
    from: 'admin',
    icon: icon(
      <path
        d="M14.5 6.5a4.5 4.5 0 0 1 6-4l-3 3 1 2 2 1 3-3a4.5 4.5 0 0 1-6 6L8 21a2.5 2.5 0 0 1-4-4z"
        transform="translate(-1 1)"
      />,
    ),
  },
];

export const tabPath = (tab: SettingsTab) => `/settings/${tab}`;

export const tabsFor = (role: AppRole) => TABS.filter((tab) => APP_ROLES.indexOf(role) >= APP_ROLES.indexOf(tab.from));

/** The tab an address belongs to, or undefined on `/settings` itself and on an address that names none. */
export const tabOf = (pathname: string) => TABS.find(({ id }) => id === pathname.split('/')[2]?.toLowerCase())?.id;

const KEY = 'ogm.settingsTab';

export function rememberTab(tab: SettingsTab): void {
  try {
    localStorage.setItem(KEY, tab);
  } catch {
    // Without storage Settings opens on Account.
  }
}

/** The tab used last, if this role still sees it. */
export function lastTab(role: AppRole): SettingsTab {
  let last: string | null = null;
  try {
    last = localStorage.getItem(KEY);
  } catch {
    // See rememberTab.
  }
  return tabsFor(role).find(({ id }) => id === last)?.id ?? 'account';
}
