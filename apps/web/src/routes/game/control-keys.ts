/** Keys the menu can capture without overriding browser shortcuts or modifier navigation. */
export function assignableKey(code: string, reserved: readonly string[] = []): boolean {
  return /^(Key[A-Z]|Digit[0-9]|Arrow(Up|Down|Left|Right)|Space)$/.test(code) && !reserved.includes(code);
}

/** What a key shows: `KeyF` → `F`, `ArrowUp` → `↑`. */
export function keyName(code: string): string {
  const arrows: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
  return arrows[code] ?? code.replace(/^(Key|Digit)/u, '').replace(/^(Shift|Control|Alt)(Left|Right)$/u, '$1');
}
