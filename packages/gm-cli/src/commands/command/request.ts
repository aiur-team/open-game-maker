import { publishedPlayLink } from '@ogm/contracts';
import { readFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import {
  AgentOutboxLine,
  CREATOR_AUDIENCE_MARKER,
  DecisionKey,
  decisionKeyMarker,
  OptionPlayable,
  playableMarker,
  MediaMeta,
  MediaLayout,
  MAX_COMMAND_OPTIONS,
  reviewMetaMarker,
  type OptionProvenance,
  validateCard,
} from '@ogm/contracts';
import { buildPackIndex, packOf } from '@ogm/asset-cards';
import { ulid } from 'ulid';
import sharp from 'sharp';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { checkOptions, readLedger } from '../../ledger/index.js';
import { provenancePairs, strings } from '../../ledger/provenance.js';
import { readLock } from '../../lock.js';
import {
  appendOutboxLine,
  gameMetadataDir,
  knownChatMessageIds,
  optionalJobContext,
  rethrowAmbiguousGame,
} from '../../outbox.js';
import { reviewAudioType, validateReviewAudio } from '../../review-audio.js';
import { stageCommandMedia, validateCommandMedia } from '../../command-media.js';

const OPTION_ID = /^[a-z0-9_-]{1,32}$/;
// The deck shows the question as one short line and never shows a link (#608): a gameplay question carries a playable
// slice instead of a URL to go and try.
export const MAX_QUESTION = 120;
export const URL_TEXT = /[a-z][a-z0-9+.-]*:\/\/|\bwww\./i;
/** Mockup rounds (`--phase mock` image picks) offer at most three options: preference mockup-options-max-3 (#2258). */
export const MAX_MOCKUP_OPTIONS = 3;
export const PHASES = ['mock', 'prototype', 'build', 'polish'] as const;

/** The `--phase` flag: the design-loop step this Command belongs to, or undefined when not given. */
export function phaseFlag(flags: Record<string, unknown>): (typeof PHASES)[number] | undefined {
  if (flags.phase === undefined || flags.phase === '') return undefined;
  const phase = String(flags.phase);
  if (!(PHASES as readonly string[]).includes(phase))
    throw new UsageError(`invalid --phase ${phase}`, `use one of ${PHASES.join(', ')}`);
  return phase as (typeof PHASES)[number];
}

export const PHASE_FLAG = {
  phase: {
    type: 'string',
    help: 'design-loop step of this pick (mock, prototype, build, polish); a mock image pick offers at most three options',
  },
} as const;

export type CommandRequestPayload = {
  command_id: `cp_${string}`;
  question: string;
  options: {
    id: string;
    label: string;
    media_id?: string;
    provenance?: OptionProvenance;
    aiGenerated?: boolean;
    playable?: OptionPlayable;
    meta?: import('@ogm/contracts').MediaMeta;
    layout?: import('@ogm/contracts').MediaLayout;
  }[];
  recommend?: string;
  blocking: boolean;
  topic?: string;
  choiceKind?: 'media' | 'audio' | 'gameplay' | 'rules' | 'feel' | 'controls' | 'confirmation' | 'verdict';
  playLink?: string;
  parity?: string;
  play_url?: string;
  choice_kind?: 'media' | 'gameplay' | 'rules' | 'feel' | 'controls' | 'confirmation' | 'verdict';
  eventMedia?: Record<
    string,
    { kind: 'image' | 'video' | 'audio'; mime_type: string; locator: string; alt_text: string }[]
  >;
};

async function generatedProvenance(
  ctx: GmContext,
  root: string,
  provenance: ReadonlyMap<string, OptionProvenance>,
): Promise<{ assets: Set<string>; packs: Set<string> }> {
  const generatedAssets = new Set<string>();
  const generatedPacks = new Set<string>();
  if (provenance.size === 0) return { assets: generatedAssets, packs: generatedPacks };

  const referencedAssets = new Set([...provenance.values()].flatMap(({ assets }) => assets));
  const referencedPacks = new Set([
    ...[...provenance.values()].flatMap(({ packs }) => packs),
    ...[...referencedAssets].flatMap((asset) => {
      const pack = packOf(asset);
      return pack ? [pack] : [];
    }),
  ]);
  const unresolvedAssets = new Set(referencedAssets);
  const unresolvedPacks = new Set(referencedPacks);

  try {
    const lock = await readLock(gameMetadataDir(ctx.cwd, root));
    for (const entry of lock?.assets ?? []) {
      if (!referencedAssets.has(entry.id)) continue;
      if (entry.meta?.generation === undefined) continue;
      unresolvedAssets.delete(entry.id);
      if (entry.meta.generation.method === 'ai') generatedAssets.add(entry.id);
    }
  } catch (error) {
    rethrowAmbiguousGame(error);
    // A lineup may be raised before its game has a valid asset lock; catalog metadata remains authoritative below.
  }

  if (ctx.assetsRoot === null) return { assets: generatedAssets, packs: generatedPacks };

  await Promise.all(
    [...referencedPacks].map(async (pack) => {
      try {
        const parsed = validateCard(
          JSON.parse(await readFile(join(ctx.assetsRoot!, 'packs', pack, 'collection.card.json'), 'utf8')),
        );
        if (!parsed.ok || parsed.card.card_type !== 'collection') return;
        unresolvedPacks.delete(pack);
        if (parsed.card.generation?.method === 'ai') generatedPacks.add(pack);
      } catch {
        // Some catalog providers exist only in the prepared index; resolve those with individual assets below.
      }
    }),
  );

  if (unresolvedAssets.size === 0 && unresolvedPacks.size === 0) {
    return { assets: generatedAssets, packs: generatedPacks };
  }

  const packsToScan = new Set([
    ...unresolvedPacks,
    ...[...unresolvedAssets].flatMap((asset) => {
      const pack = packOf(asset);
      return pack ? [pack] : [];
    }),
  ]);
  // Commands are read-only and latency-sensitive: inspect only referenced packs, never the library-wide cache.
  const index = await buildPackIndex(ctx.assetsRoot, [...packsToScan]);
  for (const card of index.cards) {
    if (unresolvedAssets.has(card.id)) {
      unresolvedAssets.delete(card.id);
      if (card.generation?.method === 'ai') generatedAssets.add(card.id);
    }
    const pack = card.card_type === 'collection' ? packOf(card.id) : undefined;
    if (pack && unresolvedPacks.has(pack)) {
      unresolvedPacks.delete(pack);
      if (card.generation?.method === 'ai') generatedPacks.add(pack);
    }
    if (unresolvedAssets.size === 0 && unresolvedPacks.size === 0) break;
  }

  return { assets: generatedAssets, packs: generatedPacks };
}

type EmitEventCall = {
  name: 'decision.requested';
  message: string;
  payload: Record<string, unknown>;
};

export function pair(raw: string, flag: string, help = 'gm help command request'): [string, string] {
  const separator = raw.indexOf('=');
  const id = raw.slice(0, separator).trim();
  const value = separator < 0 ? '' : raw.slice(separator + 1).trim();
  if (!OPTION_ID.test(id) || !value)
    throw new UsageError(`--${flag} needs id=value with id matching [a-z0-9_-]{1,32}`, help);
  return [id, value];
}

/** What `gm decide` adds to a Command: the Command's 2-5 word topic and why its recommendation is the one. */
export type DecideContext = { topic: string; reason: string };

/** `--key <key>`: the name tickets parked with `gm build park --on <key>` wait on (#680); undefined when not given. */
export function decisionKeyFlag(flags: Record<string, unknown>): string | undefined {
  if (flags.key === undefined) return undefined;
  const key = DecisionKey.safeParse(flags.key);
  if (!key.success)
    throw new UsageError(`not a decision key: ${String(flags.key)}`, 'use [a-z0-9_/-], at most 40 characters');
  return key.data;
}

export const KEY_FLAG = {
  key: { type: 'string', help: 'decision key that tickets parked with gm build park --on <key> wait on' },
} as const;

export function buildEmitEvent(payload: CommandRequestPayload, decide?: DecideContext, key?: string): EmitEventCall {
  const playables = new Map(payload.options.flatMap(({ id, playable }) => (playable ? [[id, playable] as const] : [])));
  const metadata = new Map(
    payload.options.flatMap(({ id, meta, layout }) =>
      meta || layout ? [[id, { ...(meta ? { meta } : {}), ...(layout ? { layout } : {}) }] as const] : [],
    ),
  );
  return {
    name: 'decision.requested',
    message: payload.question,
    payload: {
      question: payload.question,
      blocking: payload.blocking,
      kind: 'direction_checkpoint',
      authority: 'supervisor_allowed',
      reversibility: 'reversible',
      urgency: 'normal',
      context: {
        short_summary: decide?.topic ?? 'Direction command for the creator',
        long_context_markdown: `<!-- gm-command:${payload.command_id} -->\n${CREATOR_AUDIENCE_MARKER}\n<!-- gm-choice-kind:${payload.choiceKind ?? 'media'} -->\n${
          key === undefined ? '' : `${decisionKeyMarker(key)}\n`
        }${metadata.size > 0 ? `${reviewMetaMarker(metadata)}\n` : ''}${payload.playLink ? `<!-- gm-play-link:${payload.playLink} -->\n` : ''}${payload.parity ? `<!-- gm-parity:${payload.parity} -->\n` : ''}${
          playables.size > 0
            ? `Options are slices of the game the creator plays in the review deck.\n${playableMarker(playables)}`
            : 'Options are previews already posted in the build chat.'
        }`,
      },
      options: payload.options.map(({ id, label, playable }) => ({
        id,
        label,
        description: playable ? `Play ${label} for ${playable.seconds}s` : `Preview ${label}`,
        ...(payload.eventMedia?.[id] ? { media: payload.eventMedia[id] } : {}),
      })),
      ...(payload.recommend
        ? {
            recommendation: {
              option_id: payload.recommend,
              reason: decide?.reason ?? 'Closest to the current build direction.',
            },
          }
        : {}),
      consequence_of_delay: 'Independent work continues; the dependent step waits for the answer.',
    },
  };
}

/** How strictly one Command checks the options. */
export type CommandRules = {
  name: string;
  maxOptions: number;
  topic?: string;
  blocking?: boolean;
};

/** Validate the option flags, gate them through the feedback ledger and write the Command to the outbox (when a
 * build job is named). */
export async function requestCommand(
  ctx: GmContext,
  flags: Record<string, unknown>,
  rules: CommandRules,
): Promise<CommandRequestPayload> {
  const question = typeof flags.question === 'string' ? flags.question.trim() : '';
  if (!question) throw new UsageError('--question is required', `gm ${rules.name} --question "<question>"`);
  if (question.length > MAX_QUESTION || /[\r\n]/.test(question))
    throw new UsageError(`--question must be one line of at most ${MAX_QUESTION} characters`, 'shorten the question');
  const optionPairs = strings(flags, 'option').map((value) => pair(value, 'option'));
  if (optionPairs.length < 2 || optionPairs.length > rules.maxOptions)
    throw new UsageError(
      `${rules.name} needs 2-${rules.maxOptions} options`,
      `repeat --option <id>=<label> 2-${rules.maxOptions} times`,
    );
  const ids = optionPairs.map(([id]) => id);
  const phase = phaseFlag(flags);
  const choiceKind = flags['choice-kind'] ?? 'media';
  if (!['media', 'gameplay', 'rules', 'feel', 'controls', 'confirmation', 'verdict'].includes(String(choiceKind)))
    throw new UsageError('invalid --choice-kind', 'gm help command request');
  const needsPlay = ['gameplay', 'rules', 'feel', 'controls'].includes(String(choiceKind));
  const rawPlayLink = typeof flags['play-link'] === 'string' ? flags['play-link'].trim() : '';
  const playLink = publishedPlayLink(rawPlayLink);
  if ((needsPlay || rawPlayLink) && !playLink)
    throw new UsageError(
      'gameplay, rules, feel and controls decisions need a published play link',
      'ship your recommendation and raise the review once a playable build exists; use /play/<slug>, /live/<slug>/<ticket>, /<slug>/build/<code>, or /g/<game>?build=<id>',
    );
  const parity = typeof flags.parity === 'string' ? resolve(ctx.cwd, flags.parity) : undefined;
  if (parity && (!parity.endsWith('.json') || /\s/.test(parity) || !existsSync(parity)))
    throw new UsageError('--parity needs the parity.json written by gm design parity', 'gm help design parity');
  if (URL_TEXT.test(question) || optionPairs.some(([, label]) => URL_TEXT.test(label)))
    throw new UsageError('the question and labels must not contain links', 'use --playable to let the creator try it');
  if (new Set(ids).size !== ids.length)
    throw new UsageError('option ids must be unique', 'use a different id for each --option');

  const recommend = typeof flags.recommend === 'string' ? flags.recommend.trim() : undefined;
  if (recommend && !ids.includes(recommend))
    throw new UsageError(`recommended option "${recommend}" does not exist`, 'recommend one of the --option ids');

  // Without a build job (a host checkout or an aiur workspace, #639) the Command reaches the game's deck through aiur
  // alone: nothing is written to an outbox, and chat media, which lives in a job's chat, cannot be named.
  const { root, jobId } = optionalJobContext({
    cwd: ctx.cwd,
    job: typeof flags.job === 'string' ? flags.job : undefined,
    environmentJob: ctx.config.jobId,
  });
  if (jobId === null && strings(flags, 'media').length > 0)
    throw new UsageError('--media needs a build job', 'pass --job <id>, or use --preview or --audio without a job');
  const knownMedia: ReturnType<typeof knownChatMessageIds> =
    jobId === null ? new Map() : knownChatMessageIds(root, jobId);
  const media = new Map<string, string>();
  for (const raw of strings(flags, 'media')) {
    const [optionId, messageId] = pair(raw, 'media');
    if (!ids.includes(optionId))
      throw new UsageError(`media option "${optionId}" does not exist`, 'use an id from --option');
    const post = knownMedia.get(messageId);
    if (post === undefined)
      throw new UsageError(`unknown chat message id "${messageId}"`, `run gm chat post before gm ${rules.name}`);
    // Show, don't tell: a text-only post is words, not the thing itself.
    if (post.kind === 'text')
      throw new UsageError(
        `media for option "${optionId}" is a text post`,
        'gm chat post --image <png> or --clip <mp4> --poster <png>, then pass its id',
      );
    if (media.has(optionId))
      throw new UsageError(`option "${optionId}" has more than one media id`, 'pass one --media per option');
    media.set(optionId, messageId);
  }

  const audio = new Map<string, { locator: string; mime: string; format: string }>();
  for (const raw of strings(flags, 'audio')) {
    const [id, file] = pair(raw, 'audio');
    if (!ids.includes(id) || media.has(id) || audio.has(id))
      throw new UsageError('audio must name an option once without --media', 'pass --audio <id>=<workspace-file>');
    const type = reviewAudioType(file);
    if (!type) throw new UsageError('unsupported audio file', 'use MP3, WAV, OGG or M4A');
    let locator: string;
    try {
      locator = realpathSync(resolve(ctx.cwd, file));
      const rel = relative(realpathSync(root), locator);
      if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('outside workspace');
    } catch {
      throw new UsageError('audio is missing or outside the workspace', 'pass a workspace audio file');
    }
    validateCommandMedia(locator);
    validateReviewAudio(locator, type.format);
    audio.set(id, { locator, mime: type.mime, format: type.format });
  }

  const previews = new Map<string, string>();
  for (const raw of strings(flags, 'preview')) {
    const [id, file] = pair(raw, 'preview');
    if (!ids.includes(id) || media.has(id) || audio.has(id) || previews.has(id))
      throw new UsageError(
        'preview must name an option once without other media',
        'pass --preview <id>=<workspace-png>',
      );
    if (extname(file).toLowerCase() !== '.png')
      throw new UsageError('preview must be a PNG file', 'pass a workspace PNG');
    let source: string;
    try {
      source = realpathSync(resolve(ctx.cwd, file));
      const rel = relative(realpathSync(root), source);
      if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('outside workspace');
    } catch {
      throw new UsageError('preview is missing or outside the workspace', 'pass a workspace PNG');
    }
    validateCommandMedia(source);
    try {
      const metadata = await sharp(source).metadata();
      if (metadata.format !== 'png' || !metadata.width || !metadata.height) throw new Error('invalid PNG');
    } catch {
      throw new UsageError('preview is not a valid PNG', 'pass a captured workspace PNG');
    }
    previews.set(id, source);
  }

  const playables = playablePairs(flags, ids);
  // Show, don't tell: a question for the creator puts the thing itself (a still, clip, sound or playable slice) on
  // every option.
  const bare = ids.filter((id) => !media.has(id) && !audio.has(id) && !previews.has(id) && !playables.has(id));
  if (bare.length > 0)
    throw new UsageError(
      `option ${bare.map((id) => `"${id}"`).join(', ')} has no media`,
      'pass --media, --preview, or --audio for each option',
    );

  const provenance = provenancePairs(flags, root);
  for (const id of provenance.keys()) {
    if (!ids.includes(id)) throw new UsageError(`provenance names unknown option "${id}"`, 'use an id from --option');
  }

  const metadata = new Map<string, import('@ogm/contracts').MediaMeta>();
  for (const raw of strings(flags, 'meta')) {
    const [id, sidecar] = pair(raw, 'meta');
    if (!ids.includes(id)) throw new UsageError(`meta option "${id}" does not exist`, 'use an id from --option');
    if (metadata.has(id)) throw new UsageError(`option "${id}" has more than one --meta`, 'pass one --meta per option');
    let value: unknown;
    try {
      value = JSON.parse(await readFile(join(ctx.cwd, sidecar), 'utf8'));
    } catch {
      throw new UsageError(`cannot read metadata sidecar "${sidecar}"`, 'pass a JSON file path');
    }
    const parsed = MediaMeta.safeParse(value);
    if (!parsed.success)
      throw new UsageError(`metadata for option "${id}" is invalid`, 'check the MediaMeta JSON shape');
    metadata.set(id, parsed.data);
  }
  const layouts = new Map<string, import('@ogm/contracts').MediaLayout>();
  for (const raw of strings(flags, 'row')) {
    const [id, value] = pair(raw, 'row');
    if (!ids.includes(id)) throw new UsageError(`row option "${id}" does not exist`, 'use an id from --option');
    if (layouts.has(id)) throw new UsageError(`option "${id}" has more than one --row`, 'pass one --row per option');
    const [row, stage, ...rest] = value.split(':');
    const parsed = MediaLayout.safeParse({ row, ...(stage ? { stage } : {}) });
    if (rest.length || !parsed.success)
      throw new UsageError(`layout for option "${id}" is invalid`, 'use <row>[:original|3d|2d|candidate]');
    layouts.set(id, parsed.data);
  }

  const { assets: generatedAssets, packs: generatedPacks } = await generatedProvenance(ctx, root, provenance);
  const optionIsGenerated = (value: OptionProvenance | undefined): boolean =>
    value !== undefined &&
    (value.assets.some((asset) => generatedAssets.has(asset) || generatedPacks.has(packOf(asset) ?? '')) ||
      value.packs.some((pack) => generatedPacks.has(pack)));

  const commandId = `cp_${ulid()}` as const;
  const options = optionPairs.map(([id, label]) => ({
    id,
    label,
    ...(media.has(id) ? { media_id: media.get(id)! } : {}),
    ...(provenance.has(id) ? { provenance: provenance.get(id)! } : {}),
    ...(metadata.has(id) ? { meta: metadata.get(id)! } : {}),
    ...(layouts.has(id) ? { layout: layouts.get(id)! } : {}),
    ...(optionIsGenerated(provenance.get(id)) ? { aiGenerated: true } : {}),
    ...(playables.has(id) ? { playable: playables.get(id)! } : {}),
  }));
  // The ledger gate: an option the game's rejections already invalidated never reaches the creator.
  const verdict = checkOptions(
    options.map((option) => ({ ...option, command: commandId })),
    readLedger(gameMetadataDir(ctx.cwd, root)),
  );
  if (!verdict.ok) {
    for (const violation of verdict.violations)
      ctx.err(`${violation.kind} ${violation.option_id}: ${violation.detail}`);
    throw new UsageError(
      'refused to open a command with an option the feedback ledger rejects',
      'gm options check --option <id>=<label> to see the violations',
    );
  }

  // Mockups cost the most tokens per option (#2258): a mock image pick offers at most three; cheap picks (voices,
  // music, sound effects) and later steps keep about ten (preference review-option-count).
  const mockup = phase === 'mock' && choiceKind === 'media' && audio.size < ids.length;
  if (mockup && ids.length > MAX_MOCKUP_OPTIONS)
    throw new UsageError(
      `mockup rounds offer at most ${MAX_MOCKUP_OPTIONS} options`,
      'keep the three strongest options (preference mockup-options-max-3)',
    );
  if (choiceKind === 'media' && !mockup && ids.length < 8)
    throw new UsageError('media picks need at least eight options', 'offer about ten options, each with its own media');
  if (choiceKind === 'gameplay' && ids.some((id) => !playables.has(id)))
    throw new UsageError('gameplay choices need a playable slice for every option', 'pass --playable for each option');
  if (ids.some((id) => !media.has(id) && !audio.has(id) && !previews.has(id)))
    throw new UsageError(
      'media picks need an attachment for every option',
      'pass --media, --preview, or --audio for every option',
    );
  if (choiceKind === 'confirmation' || choiceKind === 'verdict') {
    const comparisonPreviews = ids.map((id) => {
      const post = media.has(id) ? knownMedia.get(media.get(id)!) : undefined;
      return JSON.stringify([
        post && post.kind !== 'text' ? post.file : null,
        audio.get(id)?.locator ?? null,
        previews.get(id) ?? null,
        playables.get(id) ?? null,
      ]);
    });
    const requiredCount = choiceKind === 'confirmation' ? 2 : 3;
    if (
      ids.length !== requiredCount ||
      new Set(comparisonPreviews).size !== 1 ||
      (choiceKind === 'verdict' && !['approved', 'needs_work', 'kill'].every((id) => ids.includes(id)))
    )
      throw new UsageError(
        `${choiceKind} needs ${requiredCount} options sharing one preview`,
        'for a verdict use approved, needs_work, and kill; use --choice-kind media for alternatives',
      );
  }

  const chatMedia = new Map<string, { locator: string; kind: 'image' | 'clip' }>();
  for (const [id, messageId] of media) {
    const post = knownMedia.get(messageId);
    if (!post || post.kind === 'text') continue;
    const expectedPath =
      post.kind === 'image' ? /^\.gm\/outbox\/media\/[0-9a-f]{64}\.png$/ : /^\.gm\/outbox\/media\/[0-9a-f]{64}\.mp4$/;
    if (!expectedPath.test(post.file))
      throw new UsageError('chat media has an invalid workspace path', 'post the media again');
    let locator: string;
    try {
      locator = realpathSync(join(root, post.file));
      const rel = relative(realpathSync(root), locator);
      if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('outside workspace');
    } catch {
      throw new UsageError('chat media is missing or outside the workspace', 'post the media again');
    }
    chatMedia.set(id, { locator, kind: post.kind });
  }
  for (const source of [
    ...previews.values(),
    ...[...audio.values()].map((item) => item.locator),
    ...[...chatMedia.values()].map((item) => item.locator),
  ])
    validateCommandMedia(source);

  // The printed Aiur event needs the media itself, not just the job-local chat id.
  const eventMedia: NonNullable<CommandRequestPayload['eventMedia']> = {};
  for (const [id, locator] of previews) {
    const staged = await stageCommandMedia(ctx, root, locator);
    try {
      const metadata = await sharp(staged).metadata();
      if (metadata.format !== 'png' || !metadata.width || !metadata.height) throw new Error('invalid PNG');
    } catch {
      throw new UsageError('staged preview is not a valid PNG', 'capture the preview again');
    }
    eventMedia[id] = [
      {
        kind: 'image',
        mime_type: 'image/png',
        locator: staged,
        alt_text: `Preview ${optionPairs.find(([optionId]) => optionId === id)![1]}`,
      },
    ];
  }
  for (const [id, item] of audio) {
    const staged = await stageCommandMedia(ctx, root, item.locator);
    validateReviewAudio(staged, item.format);
    eventMedia[id] = [
      {
        kind: 'audio',
        mime_type: item.mime,
        locator: staged,
        alt_text: `Audio ${optionPairs.find(([optionId]) => optionId === id)![1]}`,
      },
    ];
  }
  for (const [id, { locator, kind }] of chatMedia) {
    eventMedia[id] = [
      {
        kind: kind === 'image' ? 'image' : 'video',
        mime_type: kind === 'image' ? 'image/png' : 'video/mp4',
        locator: await stageCommandMedia(ctx, root, locator),
        alt_text: `Preview ${optionPairs.find(([optionId]) => optionId === id)![1]}`,
      },
    ];
  }

  const payload: CommandRequestPayload = {
    command_id: commandId,
    question,
    options,
    ...(recommend ? { recommend } : {}),
    blocking: rules.blocking ?? true,
    ...(rules.topic === undefined ? {} : { topic: rules.topic }),
    choice_kind: choiceKind as CommandRequestPayload['choice_kind'],
    ...(playLink ? { play_url: playLink } : {}),
  };
  if (jobId !== null) {
    const line = AgentOutboxLine.parse({
      v: 1,
      id: ulid(),
      job_id: jobId,
      at: new Date().toISOString(),
      type: 'command.request',
      payload,
    });
    appendOutboxLine(root, 'command.jsonl', line);
  }
  ctx.emit('command.request', { kind: 'direction_checkpoint' }, jobId ?? undefined);
  return {
    ...payload,
    choiceKind:
      choiceKind === 'media' && audio.size === ids.length
        ? 'audio'
        : (choiceKind as CommandRequestPayload['choiceKind']),
    ...(playLink ? { playLink } : {}),
    ...(parity ? { parity } : {}),
    eventMedia,
  };
}

export function printEmitEvent(
  ctx: GmContext,
  payload: CommandRequestPayload,
  decide?: DecideContext,
  key?: string,
): void {
  const emitEvent = buildEmitEvent(payload, decide, key);
  if (ctx.json) ctx.out(JSON.stringify({ command_id: payload.command_id, emit_event: emitEvent }));
  else {
    ctx.out(payload.command_id);
    ctx.out('Now call emit_event with this payload:');
    ctx.out(JSON.stringify(emitEvent, null, 2));
  }
}

export const command: GmCommand = {
  name: 'command request',
  summary: 'write preview choices and print the decision.requested tool call',
  usage: '--question <q> --option <id>=<label> --option <id>=<label> [options]',
  example:
    'command request --question "Keep this look?" --choice-kind confirmation --option yes=Keep --option no=Revise --preview yes=look.png --preview no=look.png --recommend yes',
  flags: {
    job: {
      type: 'string',
      help: 'build job id (defaults to GM_JOB, then .gm/context/job.json); without one nothing is written to the outbox',
    },
    question: { type: 'string', help: 'bounded direction question for the creator' },
    option: { type: 'string', multiple: true, help: `candidate id and label; repeat 2-${MAX_COMMAND_OPTIONS} times` },
    'choice-kind': {
      type: 'string',
      help: 'media (default), gameplay, rules, feel, controls, confirmation, or verdict',
    },
    'play-link': { type: 'string', help: 'HTTPS published build URL for gameplay reviews' },
    parity: { type: 'string', help: 'parity.json from gm design parity for a game UI round' },
    media: {
      type: 'string',
      multiple: true,
      help: 'option id and prior image/audio/video chat message id; repeat per option',
    },
    audio: { type: 'string', multiple: true, help: 'option id and workspace audio file; repeat per option' },
    preview: { type: 'string', multiple: true, help: 'option id and workspace PNG preview; repeat per option' },
    provenance: {
      type: 'string',
      multiple: true,
      help: 'option id and its provenance JSON or @file; repeat once per option',
    },
    meta: { type: 'string', multiple: true, help: 'option id and metadata sidecar JSON path; repeat once per option' },
    row: { type: 'string', multiple: true, help: 'option id and row[:stage] layout; repeat once per option' },
    playable: {
      type: 'string',
      multiple: true,
      help: 'option id and the scenario query its playable slice runs, e.g. a=scenario=sandbox&speed=slow',
    },
    seconds: { type: 'string', multiple: true, help: 'option id and how long its slice plays (2-30, default 8)' },
    'lead-in': { type: 'string', multiple: true, help: 'option id and the scripted move its slice plays first' },
    branch: { type: 'string', help: 'game branch whose build the playable slices run (defaults to main)' },
    recommend: { type: 'string', help: 'option id recommended by the builder' },
    blocking: { type: 'boolean', default: false, help: 'always on until aiur #7872 is deployed' },
    ...PHASE_FLAG,
    ...KEY_FLAG,
  },
  async run(ctx, _args, flags) {
    const key = decisionKeyFlag(flags);
    printEmitEvent(
      ctx,
      await requestCommand(ctx, flags, { name: 'command request', maxOptions: MAX_COMMAND_OPTIONS }),
      undefined,
      key,
    );
    return EXIT.ok;
  },
};

// `--playable <id>=<scenario>` with its optional `--seconds` and `--lead-in` per option, and one `--branch` for all.
function playablePairs(flags: Record<string, unknown>, ids: readonly string[]): Map<string, OptionPlayable> {
  const known = (raw: string, flag: string): [string, string] => {
    const [id, value] = pair(raw, flag);
    if (!ids.includes(id)) throw new UsageError(`${flag} option "${id}" does not exist`, 'use an id from --option');
    return [id, value];
  };
  const scenarios = new Map(strings(flags, 'playable').map((raw) => known(raw, 'playable')));
  if (scenarios.size !== strings(flags, 'playable').length)
    throw new UsageError('an option has more than one --playable', 'pass one --playable per option');
  const seconds = new Map(strings(flags, 'seconds').map((raw) => known(raw, 'seconds')));
  const leadIns = new Map(strings(flags, 'lead-in').map((raw) => known(raw, 'lead-in')));
  for (const id of [...seconds.keys(), ...leadIns.keys()]) {
    if (!scenarios.has(id))
      throw new UsageError(`option "${id}" has no --playable`, `add --playable ${id}=<scenario query>`);
  }
  const branch = typeof flags.branch === 'string' ? flags.branch.trim() : undefined;
  const playables = new Map<string, OptionPlayable>();
  for (const [id, scenario] of scenarios) {
    const parsed = OptionPlayable.safeParse({
      scenario,
      ...(seconds.has(id) ? { seconds: Number(seconds.get(id)) } : {}),
      ...(leadIns.has(id) ? { lead_in: leadIns.get(id) } : {}),
      ...(branch ? { branch } : {}),
    });
    if (!parsed.success)
      throw new UsageError(
        `playable "${id}" is invalid: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
        'gm help command request',
      );
    playables.set(id, parsed.data);
  }
  return playables;
}
