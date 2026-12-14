import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Db } from '@ogm/db';
import type { ReviewSubmission } from '@ogm/contracts';

const Verdict = z.enum(['pass', 'fail', 'inconclusive-host']);
const Text = z.string().max(300);

/** One viewport of `gm qa play-check`: where it played, the steps it ran and its evidence. */
const PlayCheck = z.object({
  verdict: Verdict,
  device: z.object({
    profile: z.string().max(40),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    deviceScaleFactor: z.number().positive(),
    browser: z.string().max(40),
    isMobile: z.boolean(),
    hasTouch: z.boolean(),
  }),
  path: z.array(Text).max(40),
  host: z
    .object({
      reason: Text,
      loadAverage: z.number(),
      cpus: z.number(),
      frameCount: z.number().nullable(),
      renderer: z.string().max(120).nullable(),
    })
    .optional(),
  game: z.object({ step: Text.nullable(), reason: Text, stills: z.array(z.string().max(40)).max(8) }).optional(),
});

/** The summary `gm qa play-check` records for one build (#2150). */
export const PlayCheckRecord = z.object({
  verdict: Verdict,
  build: z.object({
    gameId: z.string().max(200),
    buildId: z.string().max(200),
    corePin: z.string().max(80).nullable(),
  }),
  checks: z.array(PlayCheck).min(1).max(8),
});
export type PlayCheckRecord = z.infer<typeof PlayCheckRecord>;

const checkKey = (buildId: string) => `play-check:${buildId}`;
const heldKey = (buildId: string) => `review:play-wait:${buildId}`;

function read(db: Db, key: string): string | undefined {
  return db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get()?.value;
}

function write(db: Db, key: string, value: string): void {
  db.insert(schema.appMeta)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

const portrait = (check: z.infer<typeof PlayCheck>) =>
  check.device.profile === 'phone' &&
  check.device.isMobile &&
  check.device.hasTouch &&
  check.device.width < check.device.height;

/**
 * Keep a build's latest conclusive play: a viewport that failed, or a phone-portrait play that passed. A host that
 * could not run the play proves neither, so it never replaces what an earlier play proved.
 */
export function storePlayCheck(db: Db, record: PlayCheckRecord, at: string): boolean {
  const conclusive = record.checks.some(
    (check) => check.verdict === 'fail' || (check.verdict === 'pass' && portrait(check)),
  );
  if (!conclusive) return false;
  write(db, checkKey(record.build.buildId), JSON.stringify({ ...record, checkedAt: at }));
  return true;
}

export function latestPlayCheck(db: Db, buildId: string): PlayCheckRecord | undefined {
  const value = read(db, checkKey(buildId));
  if (!value) return undefined;
  const parsed = PlayCheckRecord.safeParse(JSON.parse(value));
  return parsed.success ? parsed.data : undefined;
}

/**
 * The viewport that proves the build on a phone: a passing portrait touch play in a mobile browser, in a record where
 * no viewport failed. Another viewport the host could not run does not undo it.
 */
export function phonePass(record: PlayCheckRecord | undefined): z.infer<typeof PlayCheck> | undefined {
  if (!record || record.verdict === 'fail' || record.checks.some((check) => check.verdict === 'fail')) return undefined;
  return record.checks.find((check) => check.verdict === 'pass' && portrait(check));
}

/** Why a build's round is not posted yet, in one line for the publisher and the Executor. */
export function playCheckWait(buildId: string, record: PlayCheckRecord | undefined): string {
  if (!record) return `build ${buildId} has no gameplay check yet; the round posts when a phone play passes`;
  const failed = record.checks.find((check) => check.verdict === 'fail');
  if (!failed)
    return `build ${buildId} has no passing phone gameplay check yet; the round posts when a phone play passes`;
  return `build ${buildId} failed its gameplay check${failed.game ? ` at ${failed.game.step ?? 'start'}: ${failed.game.reason}` : ''}; the round posts when a phone play passes`;
}

/** The card line naming the build, device and path that passed. */
export function playCheckLine(record: PlayCheckRecord, check: z.infer<typeof PlayCheck>): string {
  const core = record.build.corePin ? ` (core ${record.build.corePin})` : '';
  const device = `${check.device.browser === 'webkit' ? 'iPhone-size WebKit' : check.device.browser} ${check.device.width}×${check.device.height}${check.device.hasTouch ? ' touch' : ''}`;
  const line = `Phone check passed: build ${record.build.buildId}${core}, ${device}, ${check.path.join(' › ')}`;
  return line.length > 240 ? `${line.slice(0, 239)}…` : line;
}

/** Hold a round until its build passes on a phone; the newest submission for a build wins. */
export function holdRound(db: Db, buildId: string, submission: ReviewSubmission): void {
  write(db, heldKey(buildId), JSON.stringify(submission));
}

export function heldRound(db: Db, buildId: string): unknown {
  const value = read(db, heldKey(buildId));
  return value ? (JSON.parse(value) as unknown) : undefined;
}

export function releaseHeldRound(db: Db, buildId: string): void {
  db.delete(schema.appMeta)
    .where(eq(schema.appMeta.key, heldKey(buildId)))
    .run();
}
