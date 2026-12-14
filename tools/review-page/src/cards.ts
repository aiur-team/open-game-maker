import { publishedPlayLink } from './published-play-link.ts';

export interface Media {
  kind: 'img' | 'video' | 'audio';
  src: string;
  meta?: {
    kind?: string;
    model?: string;
    cost?: string;
    skill?: string;
    tool?: string;
    time?: string;
    ai?: boolean;
    pack?: string;
  };
  orig?: Media;
}

export interface Option {
  id: string;
  label: string;
  media: Media[];
}

export interface Card {
  key: string;
  repo: string;
  ticket: number;
  decision: string;
  title: string;
  at: string;
  mode: 'review' | 'multi' | 'matrix';
  shared: Media[];
  options: Option[];
  groups?: { id: string; label: string; media: Media[]; options: Option[] }[];
  rows?: { label: string; cells: (Option & { orig: boolean })[] }[];
  link?: string;
  appPreview?: string;
  play?: string;
  playUnchecked?: boolean;
  requiresPlay?: boolean;
  /** Internal precedence marker, removed before cards are published. */
  playSource?: 'preview' | 'command';
  /** Internal path to the round's `gm design parity` report, removed before cards are published. */
  parity?: string;
  /** Internal review round key (`gm-decision-key` marker), removed once cards are merged per round. */
  round?: string;
  take?: string;
  top?: number;
  big?: number;
  ignoreSavedBefore?: number;
  phase?: { at: string; next: string };
  source?: string;
}

export interface Command {
  decision_id: string;
  version?: number;
  question: string;
  created_at: string;
  ticket: { identifier: string | number };
  authority?: string;
  audience?: string;
  route?: string;
  kind?: string;
  context?: { authority_basis?: string; route?: string; long_context_markdown?: string };
  media?: unknown[];
  options?: { id: string; label: string; media?: unknown[] }[];
}

/** Preserve the legacy page's shared-media and per-option review shapes. */
export function commandCard(repo: string, command: Command, resolveMedia: (items: unknown[]) => Media[]): Card {
  const shared = resolveMedia(command.media ?? []);
  const options = (command.options ?? []).map((option) => ({
    id: option.id,
    label: option.label,
    media: resolveMedia(option.media ?? []),
  }));
  if (options.length > 2 && shared.length === options.length && options.every((o) => !o.media.length)) {
    options.forEach((option, index) => {
      option.media = [shared[index]!];
    });
    shared.length = 0;
  }
  if (
    command.context?.long_context_markdown?.includes('<!-- gm-choice-kind:audio -->') ||
    options.some((option) => option.media.some((item) => item.kind === 'audio'))
  ) {
    if (
      Date.parse(command.created_at) >= Date.parse('2026-12-01T03:01:05Z') &&
      options.some((option) =>
        option.media.some((item) => item.kind === 'audio' && item.src.toLowerCase().startsWith('https://')),
      )
    )
      throw new Error(`Command ${command.decision_id} has remote audio that cannot be verified; use a workspace file`);
    const missing = options.filter((option) => !option.media.some((item) => item.kind === 'audio' && item.src));
    if (missing.length)
      throw new Error(
        `Command ${command.decision_id} has no playable audio for: ${missing.map((option) => option.id).join(', ')}`,
      );
  }
  const distinct = new Set(options.map((option) => JSON.stringify(option.media))).size > 1;
  const choiceKind = command.context?.long_context_markdown?.match(/<!-- gm-choice-kind:([a-z]+) -->/i)?.[1];
  const requiresPlay = [choiceKind, command.kind].some((kind) =>
    ['gameplay', 'rules', 'feel', 'controls'].includes(kind?.toLowerCase() ?? ''),
  );
  const play = publishedPlayLink(
    command.context?.long_context_markdown?.match(/<!-- gm-play-link:([^\s<>]+) -->/)?.[1] ?? '',
  );
  const parity = command.context?.long_context_markdown?.match(/<!-- gm-parity:([^\s<>]+) -->/)?.[1];
  const round = command.context?.long_context_markdown?.match(/<!-- gm-decision-key:(\S+) -->/)?.[1];
  const perOption =
    distinct ||
    choiceKind === 'audio' ||
    (choiceKind !== 'confirmation' &&
      choiceKind !== 'verdict' &&
      !requiresPlay &&
      options.length > 1 &&
      options.every((option) => option.media.some((item) => item.kind === 'audio')));
  if (distinct && options.some((option) => option.media.length === 0))
    throw new Error(
      `Command ${command.decision_id} has no media for: ${options
        .filter((option) => !option.media.length)
        .map((option) => option.id)
        .join(', ')}`,
    );
  // Existing decisions remain reviewable; this preference applies to new media picks after Kevin's note.
  if (
    Date.parse(command.created_at) >= Date.parse('2026-12-01T03:01:05Z') &&
    options.length >= 2 &&
    options.length < 8 &&
    (choiceKind === 'media' ||
      choiceKind === 'audio' ||
      (!requiresPlay &&
        choiceKind !== 'confirmation' &&
        choiceKind !== 'verdict' &&
        distinct &&
        options.every((option) => option.media.length > 0)))
  )
    throw new Error(`Command ${command.decision_id} has fewer than eight media options`);
  const card: Card = {
    key: command.decision_id,
    repo,
    ticket: Number(String(command.ticket.identifier).replace(/^#/, '')) || 0,
    decision: command.decision_id,
    title: command.question,
    at: command.created_at,
    mode: perOption ? 'multi' : 'review',
    shared,
    options,
    ...(requiresPlay ? { requiresPlay: true } : {}),
    ...(play ? { play, playSource: 'command' as const } : {}),
    ...(parity ? { parity } : {}),
    ...(round ? { round } : {}),
  };
  if (distinct && options.filter((option) => option.label.includes(' / ')).length >= 4) {
    const rows = new Map<string, (Option & { orig: boolean })[]>();
    for (const option of options) {
      const [label, ...rest] = option.label.split(' / ');
      const cells = rows.get(label!) ?? [];
      cells.push({ ...option, orig: rest.join(' / ').trim().toLowerCase().startsWith('orig') });
      rows.set(label!, cells);
    }
    card.mode = 'matrix';
    card.options = [];
    card.rows = [...rows].map(([label, cells]) => ({
      label,
      cells: cells.sort((a, b) => Number(b.orig) - Number(a.orig)),
    }));
    return card;
  }
  if (perOption) {
    card.groups = options.map((option) => ({
      id: option.id,
      label: option.label,
      media: option.media,
      options: [
        { id: 'like', label: 'Like', media: [] },
        { id: 'dislike', label: 'Dislike', media: [] },
      ],
    }));
    card.options = [];
  } else if (options[0]) {
    for (const item of options[0].media) {
      if (!shared.some((existing) => existing.src === item.src)) shared.push(item);
    }
    card.options = options.map((option) => ({ ...option, media: [] }));
  }
  return card;
}
