import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { answeredError, inventoryPath, readInventory, writeInventory } from '../../decision-inventory.js';

/* The contract's answered_at shapes: a date, or a date-time with seconds and Z or an offset (never host-local). */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/;
const CHAT_USAGE = 'gm decisions answer <id> [<option>] --quote <creator words> --source <link> [--at <time>]';

export const command: GmCommand = {
  name: 'decisions answer',
  summary: 'record an inventory decision answer',
  usage:
    '<id> <option label> [--note <text>] [--reuse <path>]... [--generator <path>] [--reuse-note <text>] | <id> [<option label>] --quote <text> --source <link> [--at <time>]',
  flags: {
    note: { type: 'string', help: 'optional creator note from the answer comment' },
    quote: { type: 'string', help: "the creator's own words from a chat, ticket or voice answer, verbatim" },
    source: { type: 'string', help: 'with --quote, a link to the message that holds the words' },
    at: { type: 'string', help: 'with --quote, when the creator said it (ISO time; default now)' },
    reuse: { type: 'string', multiple: true, help: 'a file or folder the approved round left to build on (repeat)' },
    generator: { type: 'string', help: 'with --reuse, the script that made those files' },
    'reuse-note': { type: 'string', help: 'with --reuse, how to reuse or extend them' },
  },
  async run(ctx, args, flags) {
    const quote = typeof flags.quote === 'string' ? flags.quote.trim() : '';
    const source = typeof flags.source === 'string' ? flags.source.trim() : '';
    const at = typeof flags.at === 'string' ? flags.at.trim() : '';
    const chat = quote !== '' || source !== '' || at !== '';
    if (chat) {
      /* A chat answer (#2151) is the creator's own words and where they were said, never a paraphrase. */
      if (!quote || !source) throw new UsageError('a chat answer needs both --quote and --source', CHAT_USAGE);
      if (typeof flags.note === 'string') throw new UsageError('--note and --quote both carry the answer', CHAT_USAGE);
      if (!URL.canParse(source)) throw new UsageError(`--source must be a link to the message: ${source}`, CHAT_USAGE);
      if (at && !(ISO_TIME.test(at) && !Number.isNaN(Date.parse(at))))
        throw new UsageError(`--at must be an ISO date or a time with seconds and its offset: ${at}`, CHAT_USAGE);
    }
    if (args.length !== 2 && !(chat && args.length === 1))
      throw new UsageError('provide a decision id and answer label', 'gm decisions answer <id> <option>');
    const { file } = inventoryPath(ctx.cwd);
    const inventory = readInventory(file);
    const entry = inventory.find((decision) => decision.id === args[0]);
    if (!entry) throw new UsageError(`unknown decision ${args[0]}`, 'use an id from docs/<slug>/decisions.json');
    if (chat && entry.status === 'answered') throw answeredError(entry);
    if (!chat && entry.status !== 'asked' && entry.status !== 'defaulted')
      throw new UsageError(`decision ${entry.id} has not been asked`, 'raise it with gm decisions raise first');
    const label = args[1];
    if (label !== undefined && !entry.options.some((option) => option.label === label))
      throw new UsageError(`unknown option ${label} for ${args[0]}`, 'use one of the decision option labels');
    entry.status = 'answered';
    if (chat) {
      entry.answer = label === undefined ? quote : `${label}: ${quote}`;
      entry.answer_source = source;
      entry.answered_at = at || new Date().toISOString();
    } else {
      const note = typeof flags.note === 'string' ? flags.note.trim() : '';
      entry.answer = note ? `${label}: ${note}` : label!;
      entry.answered_at = new Date().toISOString();
    }
    const paths = Array.isArray(flags.reuse)
      ? (flags.reuse as string[]).map((path) => path.trim()).filter(Boolean)
      : [];
    const generator = typeof flags.generator === 'string' ? flags.generator.trim() : '';
    const reuseNote = typeof flags['reuse-note'] === 'string' ? flags['reuse-note'].trim() : '';
    if (paths.length === 0 && (generator || reuseNote))
      throw new UsageError('--generator and --reuse-note describe --reuse paths', 'add --reuse <path>');
    if (paths.length > 0)
      entry.reuse = { paths, ...(generator ? { generator } : {}), ...(reuseNote ? { notes: reuseNote } : {}) };
    writeInventory(file, inventory);
    ctx.out(`answered ${entry.id}: ${entry.answer}`);
    return EXIT.ok;
  },
};
