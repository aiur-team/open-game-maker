/** Server-owned undo deadline for both rounds and standalone previews. */
export const dismissalDeadline = (dismissedAt: string) => Date.parse(dismissedAt) + 5_000;
