import type { Seen } from './watch';
export type Player = { seen(): Promise<Seen>; game(): { evaluate<R>(run: () => R): Promise<Awaited<R>> } };
