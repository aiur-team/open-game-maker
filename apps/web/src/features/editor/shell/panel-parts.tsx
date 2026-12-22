import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import type { EditorCrumb } from './context';

/** Where the frame takes a slot's own header buttons, brush and overlays. */
export type EditorHosts = {
  tools: HTMLElement | null;
  chips: HTMLElement | null;
  overlay: HTMLElement | null;
  setTrail(trail: readonly EditorCrumb[] | undefined): void;
};
export const EditorHostsContext = createContext<EditorHosts>({
  tools: null,
  chips: null,
  overlay: null,
  setTrail: () => {},
});

const Into = ({ host, children }: { host: HTMLElement | null; children: ReactNode }) =>
  host ? createPortal(children, host) : null;

/** Buttons in the panel's header, before its collapse button (the boards' "Search assets"). */
export const PanelTools = ({ children }: { children: ReactNode }) => (
  <Into host={useContext(EditorHostsContext).tools}>{children}</Into>
);

/** Buttons after the subcategory chips, before the gear (the boards' "Brush"). */
export const PanelChips = ({ children }: { children: ReactNode }) => (
  <Into host={useContext(EditorHostsContext).chips}>{children}</Into>
);

/** Anything drawn over the whole editor, navs included (the boards' held card). */
export const EditorOverlay = ({ children }: { children: ReactNode }) => (
  <Into host={useContext(EditorHostsContext).overlay}>{children}</Into>
);

/** Replaces the breadcrumbs after the category while mounted, such as `Crypt hall › Settings`. Memoise the trail. */
export function usePanelTrail(trail: readonly EditorCrumb[] | undefined): void {
  const { setTrail } = useContext(EditorHostsContext);
  useLayoutEffect(() => {
    setTrail(trail);
    return () => setTrail(undefined);
  }, [setTrail, trail]);
}
