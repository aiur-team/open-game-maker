import type { Hd2dQuality } from '../quality.js';

/** Mean and p95 wall-clock ms of the fixture's `frame()` calls, per quality tier. */
export type FrameStats = Partial<Record<Hd2dQuality, { mean: number; p95: number; frames: number }>>;

declare global {
  interface Window {
    /** The HD-2D fixture's test hooks; the browser specs drive the clearing through them. */
    __hd2d?: {
      ready: boolean;
      /** Advances the scene synchronously; the browser's normal frame loop renders it. */
      step(ms: number): void;
      frame(ms: number): Promise<void>;
      hash(): string;
      info(): {
        renderer: 'phaser' | 'three';
        mounted: string[];
        frameMs: FrameStats;
        nestedHero?: boolean;
        /** `?facade=1`: the running scene document as JSON. */
        scene?: string;
      };
      /** `?facade=1`: applies a scene document to the running instance. */
      applyScene?(json: string): void;
      /** `?facade=1`: applies it the way the editor does, through the link `createHd2d` makes for `hd2d.apply`. */
      applyLinked?(json: string): void;
    };
  }
}
