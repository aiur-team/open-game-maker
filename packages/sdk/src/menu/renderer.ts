export interface ItemCenter {
  x: number;
  y: number;
  empty?: boolean;
}

export interface MenuRenderer<Item> {
  readonly dom: boolean;
  items(): Item[];
  primary(items: readonly Item[]): Item | undefined;
  canFocus?(item: Item): boolean;
  center(item: Item): ItemCenter;
  activate(item: Item): void;
  show(item: Item | undefined): void;
  hide?(item: Item): void;
  setVisible?(visible: boolean): void;
  dispose?(): void;
}
