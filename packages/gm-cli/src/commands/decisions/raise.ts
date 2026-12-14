import { publishedPlayLink } from '@ogm/contracts';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { answeredError, areaTopic, inventoryPath, readInventory, writeInventory } from '../../decision-inventory.js';
import { command as decide } from '../decide/index.js';
import { MAX_MOCKUP_OPTIONS } from '../command/request.js';
import { postChat } from '../chat/post.js';
import { extname, relative, resolve } from 'node:path';
import { alreadyAsked, readDecisions } from '../../ledger/decisions.js';
import { gameDir, workspaceRoot } from '../../outbox.js';
import { settledAnswers } from '../../settled-answers.js';

const AUDIO = /^(\.mp3|\.wav|\.ogg|\.oga|\.m4a)$/i;

function optionId(label: string, index: number): string {
  const id = label
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return id || `option-${index + 1}`;
}

export const command: GmCommand = {
  name: 'decisions raise',
  summary: 'raise an open inventory decision as a non-blocking creator Command',
  usage: '<id>',
  flags: {},
  async run(ctx, args) {
    if (args.length !== 1) throw new UsageError('provide a decision id', 'gm decisions raise <id>');
    const { file } = inventoryPath(ctx.cwd);
    const inventory = readInventory(file);
    const entry = inventory.find((decision) => decision.id === args[0]);
    if (entry?.status === 'answered')
      throw answeredError({
        ...entry,
        answer_source:
          (typeof entry.answer_source === 'string' && entry.answer_source) || relative(workspaceRoot(ctx.cwd), file),
      });
    if (!entry || entry.status !== 'open')
      throw new UsageError(`decision ${args[0]} is not open`, 'use an open decision id from gm decisions next');
    const choiceKind = typeof entry.kind === 'string' ? entry.kind : 'media';
    const playLink = typeof entry.play_link === 'string' ? entry.play_link : '';
    const needsPlay = ['gameplay', 'rules', 'feel', 'controls'].includes(choiceKind);
    if (needsPlay) {
      if (!publishedPlayLink(playLink))
        throw new UsageError(
          `decision ${entry.id} needs a published play link`,
          'ship your recommendation and raise the review once a playable build exists',
        );
      if (choiceKind === 'gameplay' && entry.options.some((option) => !option.playable))
        throw new UsageError(
          `decision ${entry.id} needs a playable scenario for every option`,
          'add playable scenario queries to the options',
        );
    }
    const topic = areaTopic(entry.area);
    const recommendedOption = entry.options.find((option) => entry.recommendation.startsWith(`${option.label}:`));
    const recommendationReason = recommendedOption
      ? entry.recommendation.slice(recommendedOption.label.length + 1).trim()
      : entry.why;
    const prior = alreadyAsked(readDecisions(gameDir(ctx.cwd)), topic, entry.question);
    if (prior) {
      entry.status = 'asked';
      entry.command_id = prior.command;
      writeInventory(file, inventory);
      ctx.out(`decision ${entry.id} was already asked; synchronized inventory status`);
      return EXIT.ok;
    }
    /* Refuse before any media is posted: the same question may already be answered under another id or in-app or
       relayed on the ticket. */
    const repeat = (await settledAnswers(ctx, { id: entry.id, topic, question: entry.question })).repeats[0];
    if (repeat) throw answeredError(repeat);
    if (entry.options.length < 2)
      throw new UsageError(`decision ${entry.id} needs at least two options before it can be raised`, 'add options');
    if (!recommendedOption)
      throw new UsageError(
        `decision ${entry.id} needs a recommendation in "option: reason" form before it can be raised`,
        'update the recommendation to name an option and its rationale',
      );
    const ids = entry.options.map((option, index) => optionId(option.label, index));
    if (new Set(ids).size !== ids.length)
      throw new UsageError(
        `decision ${entry.id} has option labels that map to duplicate ids`,
        'use distinct option labels',
      );
    const missing = entry.options.find((option) => !option.media);
    if (missing)
      throw new UsageError(
        `decision ${entry.id} option "${missing.label}" needs media${missing.media_needed ? `: ${missing.media_needed}` : ''}`,
        'attach media to every option before raising the decision',
      );
    // A mock image pick offers at most three options (preference mockup-options-max-3, #2258).
    const mockup =
      entry.phase === 'mock' &&
      choiceKind === 'media' &&
      entry.options.some((option) => !AUDIO.test(extname(option.media!)));
    if (mockup && entry.options.length > MAX_MOCKUP_OPTIONS)
      throw new UsageError(
        `decision ${entry.id} is a mockup pick and offers at most ${MAX_MOCKUP_OPTIONS} options`,
        'keep the three strongest options (preference mockup-options-max-3)',
      );
    if (choiceKind === 'media' && !mockup && entry.options.length < 8)
      throw new UsageError(
        `decision ${entry.id} needs at least eight media options before it can be raised`,
        'offer about ten distinct options with media',
      );
    const mediaIds = new Map<number, string>();
    const audioPaths = new Map<number, string>();
    const previewPaths = new Map<number, string>();
    for (const [index, option] of entry.options.entries()) {
      const media = option.media!;
      if (AUDIO.test(extname(media))) {
        audioPaths.set(index, media);
        continue;
      }
      if (/^\.png$/i.test(extname(media))) {
        previewPaths.set(index, media);
        continue;
      }
      const chatId = /^chat:[A-Za-z0-9_-]+$/.test(media) ? media.slice('chat:'.length) : null;
      if (chatId) {
        mediaIds.set(index, chatId);
      } else {
        const post = await postChat({
          cwd: ctx.cwd,
          job: ctx.config.jobId ?? undefined,
          text: `${entry.area}: ${option.label}`,
          image: resolve(ctx.cwd, media),
          emit: ctx.emit,
        });
        mediaIds.set(index, post.id);
      }
    }
    const decideContext = {
      ...ctx,
      out(line: string) {
        let output = line;
        try {
          const printed = JSON.parse(line) as {
            emit_event?: { name: string; payload: Record<string, unknown> };
          };
          if (printed.emit_event?.name === 'decision.requested') {
            printed.emit_event.payload.questions = [{ multi_select: true }];
            output = JSON.stringify(printed, null, ctx.json ? undefined : 2);
          }
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
        ctx.out(output);
      },
    };
    const result = await decide.run(decideContext, [], {
      topic,
      decision: entry.id,
      'choice-kind': choiceKind,
      'play-link': playLink,
      ...(entry.phase ? { phase: entry.phase } : {}),
      question: entry.question,
      option: entry.options.map((option, index) => `${ids[index]}=${option.label}`),
      playable: entry.options.flatMap((option, index) => (option.playable ? [`${ids[index]}=${option.playable}`] : [])),
      media: [...mediaIds].map(([index, id]) => `${ids[index]}=${id}`),
      audio: [...audioPaths].map(([index, path]) => `${ids[index]}=${path}`),
      preview: [...previewPaths].map(([index, path]) => `${ids[index]}=${path}`),
      recommend: ids[entry.options.findIndex((option) => entry.recommendation.startsWith(`${option.label}:`))],
      reason: recommendationReason || entry.why,
      blocking: false,
    });
    if (result !== EXIT.ok) return result;
    const commandId = alreadyAsked(readDecisions(gameDir(ctx.cwd)), topic, entry.question)?.command;
    if (!commandId) throw new Error('raised decision is missing from the command ledger');
    entry.status = 'asked';
    entry.command_id = commandId;
    writeInventory(file, inventory);
    return EXIT.ok;
  },
};
