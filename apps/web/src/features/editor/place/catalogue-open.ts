import { create } from 'zustand';

type Opened = {
  /** Gets the focus back. */
  opener?: HTMLButtonElement;
  /** Opened from the chat, it can also attach a file. */
  onUpload?(): void;
};

/** The editor's one catalogue: the tools' button and the chat's plus open the same panel (#5150). */
export const useCatalogueOpen = create<
  Opened & { open: boolean; ready: boolean; show(opened: Opened): void; hide(): void }
>()((set) => ({
  open: false,
  /** Set while the open category has somewhere to put a piece. */
  ready: false,
  show: (opened) => set({ onUpload: undefined, opener: undefined, ...opened, open: true }),
  hide: () => set({ open: false }),
}));
