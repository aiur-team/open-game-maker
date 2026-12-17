export function shimErrorMessage(kind: 'startup' | 'runtime', code?: 'runtime-out-of-memory'): string {
  if (code === 'runtime-out-of-memory') return 'The browser could not allocate enough memory to start the game.';
  return kind === 'startup' ? 'The game engine could not start.' : 'The game engine stopped unexpectedly.';
}
