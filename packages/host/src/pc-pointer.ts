import type { ActionFrame, PcPointerControls, PointerControls } from '@ogm/contracts/input';

import type { PointerPoint } from './pointer-cursor.js';

const directions = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
export type PcPointerFrame = Pick<ActionFrame, 'playerIndex' | 'source' | 'actions' | 'relativeLook' | 'cancelPending'>;

/** The physical keyboard and mouse act as one PC rig, including simultaneous walk and block. */
export class PcPointer {
  private readonly keys = new Set<string>();
  private buttons = 0;
  private active = false;

  constructor(
    private readonly controls: PcPointerControls,
    private readonly bindings: PointerControls,
    private readonly playerIndex: number,
    private readonly send: (frame: PcPointerFrame) => void,
  ) {}

  key(code: string, down: boolean): boolean {
    if (!directions.has(code)) return false;
    if (this.keys.has(code) === down) return true;
    if (down) this.keys.add(code);
    else this.keys.delete(code);
    this.emit();
    return true;
  }

  mouse(buttons: number, look?: PointerPoint): void {
    const held = buttons & 3;
    if (held === this.buttons && !look) return;
    this.buttons = held;
    this.emit(look);
  }

  cancel(): void {
    if (!this.active) return;
    this.keys.clear();
    this.buttons = 0;
    this.emit(undefined, true);
  }

  private emit(look?: PointerPoint, cancelPending = false): void {
    const has = (code: string) => Number(this.keys.has(code));
    this.active = !cancelPending;
    this.send({
      playerIndex: this.playerIndex,
      source: 'pointer',
      ...(cancelPending ? { cancelPending } : {}),
      ...(look ? { relativeLook: this.controls.look } : {}),
      actions: {
        [this.controls.walk]: { x: has('KeyD') - has('KeyA'), y: has('KeyS') - has('KeyW') },
        [this.bindings.primary]: !!(this.buttons & 1),
        [this.bindings.secondary]: !!(this.buttons & 2),
        ...(look ? { [this.controls.look]: look } : {}),
      },
    });
  }
}
