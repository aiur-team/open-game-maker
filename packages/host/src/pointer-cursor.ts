import type { ActionFrame, PointerControls } from '@ogm/contracts/input';

export type PointerSource = Exclude<ActionFrame['source'], 'network'>;
export type PointerPoint = Readonly<{ x: number; y: number }>;
export type PointerRect = Readonly<{ left: number; top: number; width: number; height: number }>;

type CursorButtons = { primary: boolean; secondary: boolean; drag: boolean };
type CursorUpdate = Partial<CursorButtons> & { position?: PointerPoint };
export type CursorState = Readonly<
  CursorButtons & {
    position: PointerPoint;
    dragFrom?: PointerPoint;
    source?: PointerSource;
  }
>;

const center: PointerPoint = { x: 0.5, y: 0.5 };
const released: CursorButtons = { primary: false, secondary: false, drag: false };
const unit = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.5);

export function normalizePointer(clientX: number, clientY: number, rect: PointerRect): PointerPoint {
  if (rect.width <= 0 || rect.height <= 0) return center;
  return { x: unit((clientX - rect.left) / rect.width), y: unit((clientY - rect.top) / rect.height) };
}

export function fitPointerRect(rect: PointerRect, size: { w: number; h: number }): PointerRect {
  const scale = Math.min(rect.width / size.w, rect.height / size.h);
  const width = size.w * scale;
  const height = size.h * scale;
  return { left: rect.left + (rect.width - width) / 2, top: rect.top + (rect.height - height) / 2, width, height };
}

/** One logical cursor owns the held buttons for one physical input source at a time. */
export class PointerCursor {
  private position = center;
  private buttons = { ...released };
  private source: PointerSource | undefined;
  private dragFrom: PointerPoint | undefined;
  private tick = 0;

  constructor(
    private readonly binding: PointerControls,
    private readonly playerIndex: number,
    private readonly send: (frame: ActionFrame) => void,
  ) {}

  get state(): CursorState {
    return { ...this.buttons, position: this.position, dragFrom: this.dragFrom, source: this.source };
  }

  update(source: PointerSource, patch: CursorUpdate): boolean {
    const starting = source !== this.source;
    if (starting && (this.buttons.primary || this.buttons.secondary || this.buttons.drag)) return false;
    if (starting) this.cancel();
    this.source = source;
    const previous = this.position;
    if (patch.position) this.position = { x: unit(patch.position.x), y: unit(patch.position.y) };
    const next = {
      primary: patch.primary ?? this.buttons.primary,
      secondary: patch.secondary ?? this.buttons.secondary,
      drag: patch.drag ?? this.buttons.drag,
    };
    const changed =
      starting ||
      previous.x !== this.position.x ||
      previous.y !== this.position.y ||
      next.primary !== this.buttons.primary ||
      next.secondary !== this.buttons.secondary ||
      next.drag !== this.buttons.drag;
    if (next.drag && !this.buttons.drag) this.dragFrom = previous;
    if (!next.drag) this.dragFrom = undefined;
    this.buttons = next;
    if (changed) this.emit(source);
    return true;
  }

  moveBy(source: PointerSource, x: number, y: number, rect: PointerRect): void {
    if (rect.width <= 0 || rect.height <= 0) return;
    this.update(source, { position: { x: this.position.x + x / rect.width, y: this.position.y + y / rect.height } });
  }

  tap(source: PointerSource, button: 'primary' | 'secondary'): void {
    if (this.source === source && this.buttons[button]) return;
    if (this.update(source, { [button]: true })) this.update(source, { [button]: false });
  }

  zoom(source: PointerSource, delta: number): void {
    if (!Number.isFinite(delta) || delta === 0) return;
    if (!this.update(source, {})) return;
    this.emit(source, Math.sign(delta));
    this.emit(source);
  }

  cancel(): void {
    if (!this.source) return;
    const source = this.source;
    this.source = undefined;
    this.buttons = { ...released };
    this.dragFrom = undefined;
    this.emit(source, 0, true);
  }

  private emit(source: PointerSource, zoom = 0, cancelPending = false): void {
    const { position, primary, secondary, drag } = this.binding;
    this.send({
      playerIndex: this.playerIndex,
      tick: this.tick++,
      source,
      ...(cancelPending ? { cancelPending } : {}),
      actions: {
        [position]: this.position,
        [primary]: this.buttons.primary,
        [secondary]: this.buttons.secondary,
        [drag]: this.buttons.drag,
        [this.binding.zoom]: zoom,
      },
    });
  }
}
