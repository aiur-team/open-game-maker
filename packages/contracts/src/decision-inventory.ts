import { z } from 'zod';
import { scenarioNameSchema } from './game-manifest-fields.js';
import { VIEWPORT_IDS } from './image-slots.js';

const SavedHead = z.string().regex(/^[a-f0-9]{40}$/u);
const Sha256 = z.string().regex(/^[a-f0-9]{64}$/u);
const SavedBlob = z.templateLiteral(['sha256:', Sha256]);
const Name = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u);
const ApprovalPath = z.string().regex(/^(?!\.?\.?\/)(?!.*(?:\/|^)\.{1,2}(?:\/|$))[\w.-]+(?:\/[\w.-]+)*$/u);
const PriorDecision = z.string().min(1).max(80);

export const ApprovedCapture = z.strictObject({
  screen: Name,
  scenario: scenarioNameSchema,
  viewport: z.enum(VIEWPORT_IDS),
  seed: z.int().min(0).max(4_294_967_295).optional(),
  settle_ms: z.int().min(0).max(60_000).optional(),
});

export const ApprovedState = ApprovedCapture.extend({
  head: SavedHead,
  still: SavedBlob,
  clip: SavedBlob.optional(),
  paths: z.array(ApprovalPath).min(1),
  elements: z
    .array(
      z.strictObject({
        id: Name,
        x: z.int().nonnegative(),
        y: z.int().nonnegative(),
        w: z.int().positive(),
        h: z.int().positive(),
      }),
    )
    .min(1),
  replaces: PriorDecision.optional(),
}).refine(({ elements }) => new Set(elements.map(({ id }) => id)).size === elements.length, {
  path: ['elements'],
  message: 'approved element ids must be unique',
});

export const ApprovedMedia = z
  .strictObject({
    kind: z.enum(['trailer', 'logo', 'image']),
    head: SavedHead,
    path: ApprovalPath,
    sha256: Sha256,
    source: ApprovalPath.optional(),
    slot: z.enum(['thumbnail', 'loading-landscape', 'loading-portrait']).optional(),
    replaces: PriorDecision.optional(),
  })
  .refine(({ kind, slot }) => !slot || kind === 'image', { path: ['slot'], message: 'only images have a slot' });

export type ApprovedState = z.infer<typeof ApprovedState>;
export type ApprovedMedia = z.infer<typeof ApprovedMedia>;
export type ApprovedCapture = z.infer<typeof ApprovedCapture>;

const DecisionOption = z
  .object({
    label: z.string().trim().min(1),
    media: z.string().trim().min(1).optional(),
    media_needed: z.string().trim().min(1).optional(),
    playable: z.string().trim().min(1).optional(),
  })
  .strict()
  .refine((option) => Number(option.media !== undefined) + Number(option.media_needed !== undefined) === 1, {
    message: 'each option needs exactly one of media or media_needed',
  });

/**
 * Parts or regions of an approved screen the creator excused from `gm design parity` (#2144), e.g. "use existing blobs
 * and faces". `quote` is his own words and must appear in the decision's recorded answer; a region is in CSS pixels at
 * one viewport size.
 */
export const ParityException = z
  .object({
    screen: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    parts: z.array(z.string().trim().min(1)).min(1).optional(),
    regions: z
      .array(
        z
          .object({
            size: z.string().regex(/^\d{2,4}x\d{2,4}$/),
            x: z.number().nonnegative(),
            y: z.number().nonnegative(),
            w: z.number().positive(),
            h: z.number().positive(),
          })
          .strict(),
      )
      .min(1)
      .optional(),
    quote: z.string().trim().min(1),
  })
  .strict()
  .refine((exception) => exception.parts || exception.regions, { message: 'name parts or regions' });

export const CreatorDecision = z
  .object({
    id: z.string().trim().min(1).max(80),
    command_id: z
      .string()
      .regex(/^cp_[0-7][0-9A-HJKMNP-TV-Z]{25}$/)
      .nullable()
      .optional(),
    area: z.string().trim().min(1).max(120),
    kind: z.enum(['media', 'gameplay', 'rules', 'feel', 'controls', 'confirmation', 'verdict']).optional(),
    play_link: z.string().trim().min(1).optional(),
    question: z.string().trim().min(1).max(120),
    why: z.string().trim().min(1).max(500),
    options: z.array(DecisionOption),
    recommendation: z.string().trim().min(1),
    sources: z.array(z.string().trim().min(1)),
    phase: z.enum(['mock', 'prototype', 'build', 'polish']).optional(),
    ticket: z.number().int().positive().nullable(),
    status: z.enum(['open', 'asked', 'answered', 'defaulted']),
    answer: z.string().trim().min(1).nullable().default(null),
    answered_at: z
      .union([z.string().datetime({ offset: true }), z.iso.date()])
      .nullable()
      .default(null),
    /* Where a chat, ticket or voice answer was said (#2151): a link to the creator's message; `answer` holds their words. */
    answer_source: z.string().trim().min(1).optional(),
    /* What an approved round left to build on (#1311): files, the generator that made them, and how to reuse them. */
    reuse: z
      .object({
        paths: z.array(z.string().trim().min(1)).min(1),
        generator: z.string().trim().min(1).optional(),
        notes: z.string().trim().min(1).max(500).optional(),
      })
      .strict()
      .optional(),
    parity_exception: ParityException.optional(),
    approved_state: ApprovedState.optional(),
    approved_media: ApprovedMedia.optional(),
  })
  .passthrough()
  .superRefine((entry, ctx) => {
    const legacy = typeof entry.mode === 'string';
    if (!legacy && entry.options.length < (entry.status === 'answered' ? 1 : 2))
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'decision needs more options' });
    if (!legacy && entry.status === 'asked' && entry.options.some((option) => !option.media))
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'asked decisions need media on every option' });
    if (entry.status === 'answered' && (!entry.answer || !entry.answered_at))
      ctx.addIssue({ code: 'custom', path: ['answer'], message: 'answered decisions need answer and answered_at' });
    if (entry.status !== 'answered' && (entry.answer !== null || entry.answered_at !== null))
      ctx.addIssue({ code: 'custom', path: ['answer'], message: 'unanswered decisions need null answer fields' });
    if ((entry.approved_state || entry.approved_media) && (entry.status !== 'answered' || !entry.answer_source))
      ctx.addIssue({ code: 'custom', path: ['answer_source'], message: 'a lock requires a sourced creator answer' });
    if (entry.approved_state && entry.approved_media)
      ctx.addIssue({
        code: 'custom',
        path: ['approved_media'],
        message: 'record the screen and media approvals separately',
      });
    const optionAnswer =
      entry.answer &&
      entry.options.some((option) => entry.answer === option.label || entry.answer?.startsWith(`${option.label}:`));
    const noteOnlyAnswer = entry.status === 'answered' && entry.answer !== null && !optionAnswer;
    if (entry.answer && !optionAnswer && !noteOnlyAnswer)
      ctx.addIssue({ code: 'custom', path: ['answer'], message: 'must match an option label' });
    if (
      entry.parity_exception &&
      (entry.status !== 'answered' || !entry.answer?.includes(entry.parity_exception.quote))
    )
      ctx.addIssue({
        code: 'custom',
        path: ['parity_exception', 'quote'],
        message: "a parity exception needs the creator's quote in an answered decision",
      });
  });

export const DecisionInventory = z.array(CreatorDecision).superRefine((inventory, ctx) => {
  const seen = new Set<string>();
  inventory.forEach((entry, index) => {
    if (seen.has(entry.id)) ctx.addIssue({ code: 'custom', path: [index, 'id'], message: `duplicate id ${entry.id}` });
    seen.add(entry.id);
  });
});

export type CreatorDecision = z.infer<typeof CreatorDecision>;
export type ParityException = z.infer<typeof ParityException>;
export type DecisionInventory = z.infer<typeof DecisionInventory>;

/** Questions in one first-playable plan must have one stable owner. */
export function duplicateDecisionQuestions(inventory: DecisionInventory): { first: string; second: string }[] {
  const seen = new Map<string, string>();
  const duplicates: { first: string; second: string }[] = [];
  for (const entry of inventory) {
    const key = `${entry.area.trim().toLowerCase()}\u0000${entry.question.trim().toLowerCase()}`;
    const first = seen.get(key);
    if (first) duplicates.push({ first, second: entry.id });
    else seen.set(key, entry.id);
  }
  return duplicates;
}

export const decisioninventorySchemas = {
  'decision-inventory.v1': DecisionInventory,
} satisfies Record<string, z.ZodType>;
