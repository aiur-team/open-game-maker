// CC0-1.0. Original fixture engine: a lantern that walks a line and changes colour when lit.
export function createEngine() {
  // The save bytes: position, times lit, colour.
  let memory = [128, 0, 40];
  let [x, lit, hue] = memory;
  let held = false;
  let move = 0;
  let gain = 0;
  let ticks = 0;
  let audioTicks = 0;

  const load = () => {
    [x, lit, hue] = memory;
  };

  return {
    start: load,
    write(bytes: readonly number[]) {
      memory = [...bytes];
      load();
    },
    read: (): number[] => [x!, lit!, hue!],
    hold(next: boolean) {
      if (next && !held) {
        lit = (lit! + 1) % 256;
        hue = (hue! + 47) % 256;
      }
      held = next;
    },
    steer(next: number) {
      move = Math.sign(next);
    },
    setGain(next: number) {
      gain = next;
    },
    step() {
      x = Math.min(255, Math.max(0, x! + move));
      ticks += 1;
      audioTicks += 1;
    },
    draw(context: CanvasRenderingContext2D) {
      context.fillStyle = '#161922';
      context.fillRect(0, 0, 320, 180);
      context.fillStyle = `hsl(${(hue! / 256) * 360} 80% ${held ? 75 : 55}%)`;
      context.fillRect(x! + 24, 30, 80, 120);
    },
    state: () => ({ held, gain, ticks, audioTicks }),
  };
}

export type Engine = ReturnType<typeof createEngine>;
