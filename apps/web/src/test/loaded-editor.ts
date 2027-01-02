import { beforeAll } from 'vitest';

import { loadEditor } from '../features/editor/lazy-editor';

/* Imported by a test that looks at the editor in the game screen, and not at its loading. */
beforeAll(loadEditor);
