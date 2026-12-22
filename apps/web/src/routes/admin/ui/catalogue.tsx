import { Pill } from '../../../components/Pill';
import { BUTTONS_COLLECTION } from './buttons-catalogue';
import { EDITOR_COLLECTION, NEW_GAME_COLLECTION } from './canvas-catalogue';
import { ASSETS_COLLECTION } from './collections/assets';
import { CARDS_COLLECTION } from './collections/cards';
import { CHAT_COLLECTION } from './collections/chat';
import { EDITOR_ALBUM_ENTRY } from './editor-album-entry';
import { FONTS_BOARD_ENTRY } from './fonts-board-demo';
import { FORMS_COLLECTION } from './collections/forms';
import { MODALS_COLLECTION } from './collections/modals';
import { NAVIGATION_COLLECTION } from './collections/navigation';
import { PROGRESS_COLLECTION } from './collections/progress';
import type { Collection } from './collections/shared';
export type { Collection, Entry, Status } from './collections/shared';

/*
 * The UI library catalogue (core #2422): every shared component, grouped into collections Kevin and agents can link
 * to (/admin/ui#<collection>). Order is opinion: the preferred component of a collection comes first. A new export of
 * components/glass must be listed in its collection (UiLibrary.test.tsx fails otherwise).
 */
export const COLLECTIONS: Collection[] = [
  BUTTONS_COLLECTION,
  CARDS_COLLECTION,
  MODALS_COLLECTION,
  FORMS_COLLECTION,
  {
    ...PROGRESS_COLLECTION,
    entries: [
      ...PROGRESS_COLLECTION.entries,
      {
        id: 'legacy-pill',
        name: 'Pill (components/Pill)',
        status: 'deprecated',
        rule: 'Use GlassTag.',
        importLine: "import { Pill } from '../components/Pill';",
        exports: [],
        material: 'glass',
        demo: () => <Pill>Old pill</Pill>,
      },
    ],
  },
  NAVIGATION_COLLECTION,
  CHAT_COLLECTION,
  ASSETS_COLLECTION,
  { ...NEW_GAME_COLLECTION, entries: [...NEW_GAME_COLLECTION.entries, FONTS_BOARD_ENTRY] },
  { ...EDITOR_COLLECTION, entries: [...EDITOR_COLLECTION.entries, EDITOR_ALBUM_ENTRY] },
];
