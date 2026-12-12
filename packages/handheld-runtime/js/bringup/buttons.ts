import type { ButtonResult } from './report.js';
import { optionalButtonCodes, requiredButtonCodes } from './report.js';
import { nextFrame, runtime } from './runtime.js';
import { rect, screen } from './screen.js';

const positions = {
  up: [114, 134],
  down: [114, 158],
  left: [102, 146],
  right: [126, 146],
  east: [205, 146],
  south: [193, 158],
  north: [193, 134],
  west: [181, 146],
  l1: [102, 66],
  r1: [205, 66],
  l2: [118, 66],
  r2: [189, 66],
  select: [140, 156],
  start: [166, 156],
  menu: [153, 172],
  'vol-up': [220, 101],
  'vol-down': [220, 118],
} satisfies Record<string, readonly [number, number]>;

const faceNames: Record<string, string> = {
  east: 'Right face button',
  south: 'Bottom face button',
  north: 'Top face button',
  west: 'Left face button',
  'vol-up': 'Volume +',
  'vol-down': 'Volume -',
};

export function pressedCodes(): number[] {
  const pairs = runtime.input.drain();
  const codes: number[] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    if (pairs[i + 1] === 1) codes.push(pairs[i]);
  }
  return codes;
}

export async function waitForPress(test: (code: number) => boolean, ticks: number): Promise<number | null> {
  for (let tick = 0; tick < ticks; tick++) {
    await nextFrame();
    const code = pressedCodes().find(test);
    if (code !== undefined) return code;
  }
  return null;
}

export async function readYesOrNo(buttons: ButtonResult[]): Promise<boolean | null> {
  const directionCode = (target: 'up' | 'down') => {
    const got = buttons.find((button) => button.target === target)?.got;
    return got?.length === 1 && got[0] !== 0 && got[0] !== 116 ? got[0] : requiredButtonCodes[target];
  };
  const up = directionCode('up');
  const down = directionCode('down');
  if (up === down) return null;
  const code = await waitForPress((value) => value === up || value === down, 60 * 60);
  return code === null ? null : code === up;
}

function drawButton(target: string, optional: boolean, step: 1 | 4): void {
  const name = faceNames[target] ?? target;
  screen(step, 'Buttons', optional ? `Press ${name} or wait 5 seconds` : `Press ${name}`);
  rect(91, 74, 138, 110, '#476073');
  rect(95, 78, 130, 102, '#192532');
  rect(102, 82, 110, 44, '#476073');
  rect(105, 85, 104, 38, '#121824');
  for (const [key, [x, y]] of Object.entries(positions)) {
    rect(x, y, 11, 8, key === target ? '#65e2aa' : '#476073');
  }
}

export async function readButtons(
  buttons: ButtonResult[],
  emulated: boolean,
  group: 'directions' | 'remaining',
): Promise<void> {
  for (const target of Object.keys(positions)) {
    const direction = target === 'up' || target === 'down';
    if (direction !== (group === 'directions')) continue;
    const row = buttons.find((button) => button.target === target);
    if (!row) throw new Error(`Missing Flip button profile for ${target}`);
    const optional = Object.hasOwn(optionalButtonCodes, target);
    drawButton(target, optional, direction ? 1 : 4);
    const received = new Set<number>();
    let limit = optional ? 300 : 600;
    for (let tick = 0; tick < limit; tick++) {
      await nextFrame();
      const newlyPressed = pressedCodes();
      if (newlyPressed.length && received.size === 0) {
        limit = Math.min(limit, tick + (emulated ? 3 : 19));
      }
      for (const code of newlyPressed) received.add(code);
    }
    row.got = [...received];
    row.match = row.got.length === 1 && row.got[0] === row.expected;
  }
}
