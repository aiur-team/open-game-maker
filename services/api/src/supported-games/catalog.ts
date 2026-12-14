import { SupportedGamesCatalog } from '@ogm/contracts';

// Add only integrations with verified releases and evidence. Research candidates are not supported games.
export const supportedGamesCatalog = SupportedGamesCatalog.parse({ schemaVersion: 1, games: [] });
