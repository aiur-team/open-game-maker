import { MAX_COMMAND_OPTIONS } from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { alreadyAsked, appendDecision, DECISIONS_FILE, readDecisions } from '../../ledger/decisions.js';
import { answeredError } from '../../decision-inventory.js';
import { gameMetadataDir, workspaceRoot } from '../../outbox.js';
import { settledAnswers } from '../../settled-answers.js';
import { GAME_FLAG } from '../../command-playables.js';
import { decisionKeyFlag, KEY_FLAG, PHASE_FLAG, requestCommand, printEmitEvent } from '../command/request.js';

function text(flags: Record<string, unknown>, name: string): string {
  const value = flags[name];
  return typeof value === 'string' ? value.trim() : '';
}

// A topic is the Command's title in the creator's inbox and modal: two to five plain words.
function wordCount(topic: string): number {
  return topic.split(/\s+/).filter(Boolean).length;
}

export const command: GmCommand = {
  name: 'decide',
  summary: 'ask the creator a product question and print the decision.requested tool call',
  usage:
    '--topic <2-5 words> --question <q> --option <id>=<label> --media <id>=<chat-message-id> ... --recommend <id> --reason <why>',
  example:
    'decide --topic "Approve look" --question "Keep this look?" --choice-kind confirmation --option yes=Keep --option no=Revise --media yes=<msg> --media no=<msg> --recommend yes --reason "Matches the approved direction"',
  flags: {
    job: { type: 'string', help: 'build job id (defaults to GM_JOB, then .gm/context/job.json)' },
    topic: { type: 'string', help: '2-5 word title for the inbox; related questions share one' },
    question: { type: 'string', help: 'the player-facing question, in plain words' },
    'choice-kind': {
      type: 'string',
      help: 'media (default), gameplay, rules, feel, controls, confirmation, or verdict',
    },
    'play-link': { type: 'string', help: 'HTTPS published build URL for gameplay reviews' },
    option: {
      type: 'string',
      multiple: true,
      help: `candidate id and label; as many as the question needs (2-${MAX_COMMAND_OPTIONS})`,
    },
    media: {
      type: 'string',
      multiple: true,
      help: 'option id and its chat message id; one per option (or --preview / --audio)',
    },
    audio: { type: 'string', multiple: true, help: 'option id and workspace audio file; repeat per option' },
    preview: { type: 'string', multiple: true, help: 'option id and workspace PNG preview; repeat per option' },
    provenance: {
      type: 'string',
      multiple: true,
      help: 'option id and its provenance JSON or @file; repeat once per option',
    },
    playable: {
      type: 'string',
      multiple: true,
      help: 'option id and the scenario query its playable slice runs; counts as its media',
    },
    seconds: { type: 'string', multiple: true, help: 'option id and how long its slice plays (2-30, default 8)' },
    'lead-in': { type: 'string', multiple: true, help: 'option id and the scripted move its slice plays first' },
    branch: { type: 'string', help: 'game branch whose build the playable slices run (defaults to main)' },
    ...GAME_FLAG,
    recommend: { type: 'string', help: 'option id you recommend' },
    reason: { type: 'string', help: 'one line: why the recommended option' },
    decision: { type: 'string', help: "the game's decision inventory id this Command asks" },
    revisit: { type: 'boolean', default: false, help: 'ask a recorded question again because the creator reopened it' },
    blocking: {
      type: 'boolean',
      default: false,
      help: 'block only when the ticket cannot proceed without the answer; picks stay non-blocking',
    },
    ...PHASE_FLAG,
    ...KEY_FLAG,
  },
  async run(ctx, _args, flags) {
    const topic = text(flags, 'topic');
    const words = wordCount(topic);
    if (words < 2 || words > 5 || topic.length > 80)
      throw new UsageError('--topic needs 2-5 words', 'gm decide --topic "Hero jump feel" ...');
    if (!text(flags, 'recommend'))
      throw new UsageError('--recommend is required', 'name the option you would pick with --recommend <id>');
    const reason = text(flags, 'reason');
    if (!reason) throw new UsageError('--reason is required', 'say in one line why with --reason "<why>"');
    if (reason.length > 500) throw new UsageError('--reason exceeds 500 characters', 'keep the reason to one line');
    const key = decisionKeyFlag(flags);

    // What the creator settled is not asked again unless he ticked Re-review (#2134, #2152): the game's inventory, his
    // in-app answers and the relay's answers on the ticket; a round under an answered topic shows his kept picks and
    // asks only what is new.
    const settled = await settledAnswers(ctx, {
      id: text(flags, 'decision') || undefined,
      topic,
      question: text(flags, 'question'),
    });
    if (settled.repeats[0] && flags.revisit !== true) throw answeredError(settled.repeats[0]);
    for (const related of settled.related)
      ctx.err(
        `warning: "${topic}" already has an answered decision ${related.id}: ${related.answer}; show it as kept and ask only about new options`,
      );

    // No duplicates: a question already put to the creator is open or settled, so it is not asked again unless they
    // reopened it. Related questions share a topic, so a new question under a recorded topic is fine.
    const dir = gameMetadataDir(ctx.cwd, workspaceRoot(ctx.cwd));
    const earlier = alreadyAsked(readDecisions(dir), topic, text(flags, 'question'));
    if (earlier && flags.revisit !== true)
      throw new UsageError(
        `"${earlier.question}" was already asked under "${earlier.topic}" (${earlier.command}) and is in ${DECISIONS_FILE}`,
        `use its answer (gm command wait ${earlier.command}); pass --revisit only when the creator reopened it`,
      );

    const payload = await requestCommand(ctx, flags, {
      name: 'decide',
      maxOptions: MAX_COMMAND_OPTIONS,
      topic,
      blocking: flags.blocking === true,
    });
    appendDecision(dir, {
      command: payload.command_id,
      topic,
      question: payload.question,
      options: payload.options.map(({ id }) => id),
      recommend: payload.recommend!,
      at: new Date().toISOString(),
      ...(earlier ? { revisits: earlier.command } : {}),
    });
    printEmitEvent(ctx, payload, { topic, reason }, key);
    return EXIT.ok;
  },
};
