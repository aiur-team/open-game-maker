import type { StandardPad } from './input-profile.js';

type Sample = { id: string; buttons: boolean[]; values: number[]; axes: number[] };

export class GamepadActivity {
  private readonly previous = new Map<number, Sample>();

  sample(pads: readonly (StandardPad | null)[], analogButtons: ReadonlySet<number>): Set<number> {
    const fresh = new Set<number>();
    const connected = new Set<number>();
    for (const pad of pads) {
      if (!pad?.connected) continue;
      connected.add(pad.index);
      const previous = this.previous.get(pad.index);
      const same = previous?.id === pad.id ? previous : undefined;
      let freshAxis = false;
      const axes = pad.axes.map((axis, index) => {
        const last = same?.axes[index] ?? 0;
        const changed = Math.abs(axis - last) > 0.15;
        const active = Math.abs(axis) > 0.15;
        const crossed = active && Math.abs(last) <= 0.15;
        freshAxis ||= crossed || (active && changed);
        return !active || changed || crossed ? axis : last;
      });
      let freshButton = false;
      const values = pad.buttons.map((button, index) => {
        const last = same?.values[index] ?? 0;
        const analog = analogButtons.has(index);
        freshButton ||=
          (button.pressed && !same?.buttons[index]) ||
          (analog && button.value > 0 && (last <= 0 || button.value - last > 0.15));
        return button.value <= 0 || last <= 0 || Math.abs(button.value - last) > 0.15 ? button.value : last;
      });
      if (freshAxis || freshButton) fresh.add(pad.index);
      this.previous.set(pad.index, {
        id: pad.id,
        buttons: pad.buttons.map((button) => button.pressed),
        values,
        axes,
      });
    }
    for (const index of this.previous.keys()) if (!connected.has(index)) this.previous.delete(index);
    return fresh;
  }
}
