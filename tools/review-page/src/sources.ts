import type { Card, Command, Media } from './cards.ts';
import { commandCard } from './cards.ts';
import { InvalidAudioError } from './media.ts';

export { collectReviewTickets } from './ticket-sources.ts';

export interface Source {
  key: string;
  checkout: string;
  repository: string;
  aiur: string;
  gh?: string;
  decideRepo: string;
  id?: string;
  reviewLabel?: string;
  repair?: string;
  repairConfig?: string;
  trustedAuthors?: string[];
  appPreviewOrigin?: string;
}
export type Run = (program: string, args: string[], cwd: string) => string;
function readWithRetry(run: Run, program: string, args: string[], cwd: string): string {
  try {
    return run(program, args, cwd);
  } catch {
    return run(program, args, cwd);
  }
}

/** Fetch all open creator Commands; an unavailable source fails the build closed. */
export function collectCommands(
  source: Source,
  run: Run,
  media: (items: unknown[]) => Media[],
  quarantine?: (entry: {
    repo: string;
    source?: string;
    ticket: number;
    decision: string;
    version?: number;
    reason: string;
  }) => void,
): Card[] {
  const listing = readWithRetry(run, source.aiur, ['commands', '--filter', 'open'], source.checkout);
  if (!listing.includes('Commands captured')) throw new Error(`Cannot read Commands for ${source.key}`);
  const ids = [...listing.matchAll(/^(dec_[0-9a-f]+)\s+Needs you\b/gm)].map((match) => match[1]!);
  return ids.flatMap((id) => {
    const response = JSON.parse(readWithRetry(run, source.aiur, ['commands', id, '--json'], source.checkout)) as {
      data?: { selected?: Command };
    };
    const selected = response.data?.selected;
    if (!selected || selected.decision_id !== id) throw new Error(`Cannot read Command ${id}`);
    const creator =
      selected.audience === 'creator' ||
      selected.context?.long_context_markdown?.includes('<!-- gm-audience:creator -->') === true;
    const executorRoute = [selected.route ?? selected.context?.route, selected.kind].some(
      (value) =>
        typeof value === 'string' && /^(executor|dispatch|claim|tracker|budget|ci)/i.test(value.replace(/[- ]/g, '_')),
    );
    if (
      selected.audience === 'executor' ||
      executorRoute ||
      (selected.authority === 'supervisor_allowed' && !creator) ||
      (selected.context?.authority_basis !== undefined && selected.context.authority_basis !== 'product') ||
      /^(dispatch stopped|rework_claim|tracker|claim|orphaned|budget|CI\b)|dispatch stopped|:rework_claim|orphaned_claim|tracker retry/i.test(
        selected.question,
      )
    )
      return [];
    let card: Card;
    try {
      card = commandCard(source.key, selected, media);
    } catch (error) {
      const isAudioItem = (item: unknown) => {
        if (!item || typeof item !== 'object') return false;
        const value = item as { kind?: unknown; mime_type?: unknown; locator?: { value?: unknown } };
        return (
          value.kind === 'audio' ||
          (typeof value.mime_type === 'string' && value.mime_type.toLowerCase().startsWith('audio/')) ||
          (typeof value.locator?.value === 'string' && /\.(?:mp3|wav|ogg|oga|m4a)(?:\?|$)/i.test(value.locator.value))
        );
      };
      const isAudio =
        selected.context?.long_context_markdown?.includes('<!-- gm-choice-kind:audio -->') ||
        selected.media?.some(isAudioItem) ||
        selected.options?.some((option) => option.media?.some(isAudioItem));
      const reason = error instanceof Error ? error.message : String(error);
      const confirmedMissing =
        error instanceof InvalidAudioError ||
        reason.includes('has no playable audio') ||
        reason === 'Command media is missing, unsupported, or outside the allowed roots';
      if (
        quarantine &&
        isAudio &&
        confirmedMissing &&
        Date.parse(selected.created_at) < Date.parse('2026-12-01T03:01:05Z')
      ) {
        quarantine({
          repo: source.key,
          ...(source.id ? { source: source.id } : {}),
          ticket: Number(String(selected.ticket.identifier).replace(/^#/, '')) || 0,
          decision: id,
          ...(selected.version === undefined ? {} : { version: selected.version }),
          reason,
        });
        return [];
      }
      throw new Error(`Command ${id}: ${reason}`, { cause: error });
    }
    if (source.id) card.source = source.id;
    return [card];
  });
}
