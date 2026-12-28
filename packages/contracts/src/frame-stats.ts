import { z } from 'zod';

/** Upper bounds (ms, inclusive) of the frame-time buckets; the last bucket holds every longer frame. */
export const FRAME_BUCKET_LIMITS_MS = [17, 25, 34, 50, 100] as const;
export const FRAME_DEVICE_KINDS = ['ipad', 'iphone', 'android', 'computer'] as const;

const count = z.number().int().min(0).max(0xffff_ffff);

/**
 * The `props` of one `frame_stats` play event: how smoothly the game screen drew on the player's device. Numbers and
 * fixed words only, so nothing typed by a person can ride along; unknown keys are refused.
 */
export const FrameStatsSchema = z
  .object({
    /** Frames per bucket of `FRAME_BUCKET_LIMITS_MS`, then the frames over the last limit. */
    buckets: z.array(count).length(FRAME_BUCKET_LIMITS_MS.length + 1),
    worstMs: z.number().int().min(0).max(600_000),
    /** The game frame's size in CSS pixels; its canvas is this times `dpr`. */
    width: z.number().int().min(0).max(16_384),
    height: z.number().int().min(0).max(16_384),
    dpr: z.number().min(0).max(16),
    deviceKind: z.enum(FRAME_DEVICE_KINDS),
    /** Only a build's id: a fixed prefix, so no free text fits here. */
    buildId: z.string().regex(/^build_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
    /** 1 in the first summary of a session that began less than 30 s after play stopped with no leave, else 0. */
    reloadedMidMatch: z.number().int().min(0).max(10).optional(),
    /** Times the app reloaded a game frame whose loading had stopped, reported once; left out when none. */
    loadRestarts: z.number().int().min(1).max(10).optional(),
  })
  .strict();
export type FrameStats = z.infer<typeof FrameStatsSchema>;
