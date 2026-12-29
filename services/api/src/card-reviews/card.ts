import { createHash } from 'node:crypto';
import { GameCommand, publishedPlayLink, type CommandOption, type CommandReview } from '@ogm/contracts';
import { z } from 'zod';

// One round's `card.json`, as workers stage it in `assets-local/review/pr-looks/<round>/` for the review relay
// (ops/patches/review-card-evidence.md). Only the fields the app shows are read; the rest stays the relay's.
const File = z
  .string()
  .max(200)
  .refine((path) => path.split('/').every((part) => /^[A-Za-z0-9_.-]+$/u.test(part) && part !== '.' && part !== '..'));
const CardMedia = z.object({ file: File, label: z.string().optional(), note: z.string().optional() });
const CardOption = z.union([
  z.string().trim().min(1),
  z.object({ label: z.string().trim().min(1), file: File.optional() }),
]);
export const CardFile = z.object({
  title: z.string().trim().min(1),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/u),
  ticket: z.coerce.number().int().positive(),
  // A worker's question to the creator (`kind: "question"`) offers its own options; a round reviews its media.
  kind: z.string().optional(),
  question: z.string().trim().min(1).optional(),
  notes: z.string().trim().min(1).optional(),
  play: z.string().optional(),
  blocking: z.boolean().optional(),
  media: z.array(CardMedia).max(64).optional(),
  options: z.array(CardOption).max(12).optional(),
});
export type CardFile = z.infer<typeof CardFile>;

export type Card = { id: string; folder: string; openedAt: string; file: CardFile };

// Opaque and content-addressed: a worker that rewrites its card for a new round gets a new card, so an answer to the
// old round never closes the new one. Shaped like an aiur decision id, which a Task identity requires; the answer
// route tells a card from an aiur Command by finding it among the open cards.
export function cardId(folder: string, bytes: Uint8Array): string {
  return `dec_${createHash('sha256').update('ogm-card\0').update(folder).update('\0').update(bytes).digest('hex').slice(0, 16)}`;
}

export const answerKey = (id: string) => `review-${id}`;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const slug = (label: string, index: number) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .slice(0, 28) || `o${index + 1}`;

// A question, or options that carry their own pictures, is answered by picking one of them.
const asksForPick = (card: CardFile) =>
  card.kind === 'question' || !!card.options?.some((option) => typeof option !== 'string' && option.file);
/** A round with several pictures or clips: each is judged on its own, so its answer has no single pick. */
const judgesEach = (card: CardFile) => !asksForPick(card) && (card.media?.length ?? 0) >= 2;

/** The card's options before media: each names the file it shows, if any. */
export function cardOptions(card: CardFile): { id: string; label: string; file?: string }[] {
  const media = card.media ?? [];
  const labelled = card.options?.map((option) => (typeof option === 'string' ? { label: option } : option));
  if (asksForPick(card)) {
    return (labelled ?? []).map((option, index) => ({
      id: `o${index + 1}`,
      label: clip(option.label, 200),
      ...('file' in option && option.file ? { file: option.file } : {}),
    }));
  }
  if (judgesEach(card))
    return media.slice(0, 12).map((item, index) => ({
      id: `m${index + 1}`,
      label: clip(item.label?.trim() || item.file, 200),
      file: item.file,
    }));
  const verdicts = labelled?.length ? labelled : [{ label: 'Approve' }, { label: 'Needs changes' }];
  const seen = new Set<string>();
  return verdicts.map((option, index) => {
    let id = slug(option.label, index);
    if (seen.has(id)) id = `o${index + 1}`;
    seen.add(id);
    // The shared card shows a picture without its label, so only the first verdict carries the round's one picture.
    return { id, label: clip(option.label, 200), ...(index === 0 && media[0] ? { file: media[0].file } : {}) };
  });
}

/** The card as a core Command the Tasks and Reviews screens already render; null when it cannot be one. */
export function cardCommand(
  card: Card,
  media: ReadonlyMap<string, NonNullable<CommandOption['media']>>,
  appOrigin: string,
): GameCommand | null {
  const { file } = card;
  const options = cardOptions(file);
  let play: string | undefined;
  try {
    play = file.play ? publishedPlayLink(new URL(file.play, appOrigin).toString()) : undefined;
  } catch {
    play = undefined;
  }
  const parsed = GameCommand.safeParse({
    job_id: null,
    ticket: String(file.ticket),
    title: clip(file.title, 200),
    command_id: card.id,
    decision_id: card.id,
    version: 1,
    question: clip(file.question ?? file.notes ?? file.title, 8000),
    ...(play ? { play_url: play } : {}),
    options: options.map(({ id, label, file: path }) => {
      const shown = path ? media.get(path) : undefined;
      return { id, label, ...(shown ? { media: shown } : {}) };
    }),
    blocking: file.blocking ?? false,
    ...(judgesEach(file) ? { pick: 'many' } : {}),
    // The app takes an option without media for a review whose pictures are missing, unless the card asks in words. A
    // picture the card names but cannot show stays missing, so nobody judges what they never saw.
    ...(options.some((option) => !option.file) && options.every((option) => !option.file || media.has(option.file))
      ? { text_only: true }
      : {}),
    opened_at: card.openedAt,
  });
  return parsed.success ? parsed.data : null;
}

const quoted = (text: string) => `"${text.replaceAll('\n', ' ').trim()}"`;
const noted = (text?: string) => (text?.trim() ? `: ${quoted(text)}` : '');

// The shared review card sends "Needs changes" as a dislike whose reason starts with those words.
function dislikeLine(label: string, reason = ''): string {
  const changes = /^Needs changes(?:: ?|$)/u.exec(reason);
  return changes
    ? `- Needs changes: ${label}${noted(reason.slice(changes[0].length))}`
    : `- Disliked: ${label}${noted(reason)}`;
}

/** The creator's answer in plain words: the message the ticket's worker reads with `gm work messages`. */
export function answerText(card: Card, optionId: string, review?: CommandReview): string {
  const options = cardOptions(card.file);
  const each = judgesEach(card.file);
  const label = (id: string) => options.find((option) => option.id === id)?.label ?? id;
  const lines = ['## Creator feedback', `Review card: ${card.file.title} (${card.id}, ${card.folder})`];
  if (!review) lines.push(`- Answer: ${label(optionId)}`);
  else {
    for (const id of review.likes)
      lines.push(
        `- ${each ? 'Liked' : 'Answer'}: ${label(id)}${noted(review.liked_notes?.find((item) => item.option_id === id)?.reason)}`,
      );
    for (const { option_id: id, reason } of review.dislikes) lines.push(dislikeLine(label(id), reason));
    if (review.notes) lines.push(`- Notes: ${quoted(review.notes)}`);
    const unjudged = options.filter(
      ({ id }) => !review.likes.includes(id) && !review.dislikes.some((item) => item.option_id === id),
    );
    if (each && unjudged.length) lines.push(`- Not judged: ${unjudged.map((option) => option.label).join('; ')}`);
    if (!each && !review.likes.length) lines.push('- No option was picked.');
    if (review.reReview) lines.push('- Send it back for another review after the changes.');
  }
  lines.push('Done: this is the creator’s final answer for this round.');
  return lines.join('\n');
}
