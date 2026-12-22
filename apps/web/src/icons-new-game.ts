/** The New Game flow's genre, mood, setting and player-count icons: 24-unit line drawings (stroke 2) that icons.ts
   draws on its 256 grid. */
export const NEW_GAME_ICON_BODIES: Record<string, string> = {
  'ng-shooter':
    '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  'ng-adventure': '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5z"/>',
  'ng-rpg': '<path d="M14.5 17.5 21 11V3h-8l-6.5 6.5M5 9l10 10M3 21l6.5-6.5M3 18l3 3"/>',
  'ng-sports': '<circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18"/>',
  'ng-racing': '<path d="M5 21V4h12l-2 4 2 4H5"/>',
  'ng-strategy':
    '<circle cx="6" cy="18" r="2"/><path d="M4 4l4 4M8 4 4 8M15 15l5 5M20 15l-5 5M8 18h4a4 4 0 0 0 4-4V8"/>',
  'ng-puzzle': '<path d="M9 4h6v4h4v6h-4v6H9v-6H5V8h4z"/>',
  'ng-battle': '<path d="M5 19 19 5M5 5l14 14"/>',
  'ng-platformer': '<circle cx="14" cy="5" r="2"/><path d="M5 20l4-6 3 2 2-5 5 3M9 14l-2-3 5-3"/>',
  'ng-sim': '<path d="M4 11 12 4l8 7v9H4zM10 20v-5h4v5"/>',
  'ng-roguelike': '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h.01M15 15h.01M15 9h.01M9 15h.01"/>',
  'ng-craft': '<path d="M3 21 14.5 9.5M6 5c5-3 10-2 13 1s4 8 1 13c-.4-4.2-2-7.4-4.7-10.1S9.8 5.5 6 5Z"/>',
  'ng-tcg': '<rect x="3" y="6" width="11" height="15" rx="2"/><path d="M8 3h11a2 2 0 0 1 2 2v13"/>',
  'ng-rhythm': '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  'ng-retro':
    '<rect x="3" y="6" width="18" height="12" rx="2"></rect><circle cx="8.5" cy="12" r="2"/><circle cx="15.5" cy="12" r="2"/><path d="M8.5 14h7"/>',
  'ng-future':
    '<path d="M12 3c3 2 5 5.5 5 9.5L15 15H9l-2-2.5C7 8.5 9 5 12 3z"/><circle cx="12" cy="9.5" r="1.6"/><path d="M9 15l-2 4 3-1M15 15l2 4-3-1"/>',
  'ng-cool': '<path d="M2 9h20"/><path d="M3.5 9c0 4 1.4 6 3.8 6s3.4-2 3.4-6M13.3 9c0 4 1 6 3.4 6s3.8-2 3.8-6"/>',
  'ng-cute': '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  'ng-old': '<path d="M7 3h10M7 21h10M8 3v3a4 4 0 0 0 8 0V3M8 21v-3a4 4 0 0 1 8 0v3"/>',
  'ng-creepy':
    '<path d="M12 3a7 7 0 0 0-7 7v4l2 2v3h10v-3l2-2v-4a7 7 0 0 0-7-7z"/><circle cx="9" cy="11" r="1.5"/><circle cx="15" cy="11" r="1.5"/><path d="M10 19v-2M14 19v-2"/>',
  'ng-cozy':
    '<path d="M5 9h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M9 3c0 1.5 1 1.5 1 3M12.5 3c0 1.5 1 1.5 1 3"/>',
  'ng-epic': '<path d="M4 18h16M4 18 3 7l5 4 4-6 4 6 5-4-1 11"/>',
  'ng-surreal': '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  'ng-funny': '<circle cx="12" cy="12" r="9"/><path d="M8 14a4 4 0 0 0 8 0"/><path d="M9 9.5h.01M15 9.5h.01"/>',
  'ng-calm': '<path d="M5 19c0-8 5-14 14-14 0 9-6 14-14 14z"/><path d="M5 19 13 11"/>',
  'ng-dungeon': '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/>',
  'ng-forest': '<path d="M12 3 6 11h3l-4 6h14l-4-6h3z"/><path d="M12 17v4"/>',
  'ng-space':
    '<circle cx="12" cy="12" r="5"/><path d="M4.5 15.5C2.5 18 3 19.5 6 19c3-.5 8-3.5 11.5-7S21.5 5 19 4.5c-1-.2-2.3.2-3.6 1"/>',
  'ng-city': '<path d="M4 21V8l6-3v16M10 21V10h10v11M3 21h18M14 13h2M14 16h2M6.5 11h1M6.5 14h1"/>',
  'ng-ocean':
    '<path d="M3 8c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0M3 13c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0M3 18c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0"/>',
  'ng-desert': '<path d="M12 21V5a2 2 0 0 1 4 0v16M12 14H9a2 2 0 0 1-2-2V9M16 12h1.5a2 2 0 0 0 2-2V8M5 21h14"/>',
  'ng-sky': '<path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 9.5z"/>',
  'ng-snow': '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 6l2.5-1.5M9.5 19.5 12 18l2.5 1.5"/>',
  'ng-castle': '<path d="M4 21V9h3V6h2v3h2V6h2v3h2V6h2v3h3v12z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4"/>',
  'ng-farm': '<path d="M3 21V10l9-6 9 6v11z"/><path d="M8 21v-7h8v7M8 14l8 7M16 14l-8 7"/>',
  'ng-haunted': '<path d="M6 20V11a6 6 0 0 1 12 0v9l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5z"/><path d="M10 11h.01M14 11h.01"/>',
  'ng-single': '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  'ng-multi':
    '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.8"/><path d="M16 14.2a5.5 5.5 0 0 1 6 5.8"/>',
  'ng-other': '<path d="M12 5v14M5 12h14"/>',
};
