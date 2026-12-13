import type { ReactNode } from 'react';

function DeviceIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 48 48"
      width="60"
      height="60"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

// Silhouettes from Export.dc.html, canvas version 1797068688-cfe1.
export const deckExportDevices = [
  {
    label: 'Miyoo Mini Flip',
    soon: false,
    icon: (
      <DeviceIcon>
        <rect x="11" y="4" width="26" height="19" rx="3" />
        <rect x="15" y="8" width="18" height="11" rx="1" />
        <rect x="11" y="25" width="26" height="19" rx="3" />
        <path d="M17 31v6M14 34h6" />
        <circle cx="30" cy="32" r="1.6" fill="currentColor" />
        <circle cx="33" cy="36" r="1.6" fill="currentColor" />
      </DeviceIcon>
    ),
  },
  {
    label: 'Steam Deck',
    soon: false,
    icon: (
      <DeviceIcon>
        <rect x="2" y="14" width="44" height="20" rx="10" />
        <rect x="14" y="18" width="20" height="12" rx="1.5" />
        <circle cx="8.5" cy="20.5" r="2.4" />
        <circle cx="39.5" cy="20.5" r="2.4" />
        <path d="M7 27v4M5 29h4" />
        <circle cx="39.5" cy="28.5" r="1.4" fill="currentColor" />
      </DeviceIcon>
    ),
  },
  {
    label: 'Android handheld',
    soon: true,
    icon: (
      <DeviceIcon>
        <rect x="4" y="12" width="40" height="24" rx="6" />
        <rect x="13" y="16" width="22" height="16" rx="1.5" />
        <path d="M8.5 21v6M5.5 24h6" />
        <circle cx="39" cy="21.5" r="1.5" fill="currentColor" />
        <circle cx="39" cy="27" r="1.5" fill="currentColor" />
      </DeviceIcon>
    ),
  },
  {
    label: 'Other handhelds',
    soon: true,
    icon: (
      <DeviceIcon>
        <path d="M14 15h20a10 10 0 0 1 9.8 12l-1.2 6a5 5 0 0 1-8.6 2.2L30 31H18l-4 4.2a5 5 0 0 1-8.6-2.2l-1.2-6A10 10 0 0 1 14 15z" />
        <path d="M14 21v7M10.5 24.5h7" />
        <circle cx="32" cy="22.5" r="1.6" fill="currentColor" />
        <circle cx="36" cy="27" r="1.6" fill="currentColor" />
      </DeviceIcon>
    ),
  },
] as const;
