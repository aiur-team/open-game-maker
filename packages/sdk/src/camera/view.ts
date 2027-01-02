import type { EditorView } from '@ogm/contracts';

/** The game's own view. */
export const HOME_VIEW: EditorView = { pan: [0, 0], zoom: 1 };

export const isHome = ({ pan: [x, y], zoom }: EditorView): boolean => x === 0 && y === 0 && zoom === 1;
