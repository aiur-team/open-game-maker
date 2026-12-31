import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';

import { userRequest } from '../../account/client.js';
import { GAME_FLAG, good, sameGame, ticketOf } from '../../account/tickets.js';
import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};
type Option = { label: string; file?: string };

/** `Label=picture.png`, or a label alone. Only the end is a picture, so a label may hold a "=". */
function optionOf(ctx: GmContext, text: string): Option {
  const at = text.lastIndexOf('=');
  const type = at > 0 ? TYPES[extname(text).toLowerCase()] : undefined;
  if (!type) return { label: text.trim() };
  const file = resolve(ctx.cwd, text.slice(at + 1).trim());
  if (!existsSync(file)) throw new UsageError(`there is no picture ${file}`, 'gm help review ask');
  return { label: text.slice(0, at).trim(), file };
}

export const command: GmCommand = {
  name: 'review ask',
  summary: 'ask the owner to decide on a ticket, or to review pictures; gm review answer gets the answer',
  usage: '<ticket> --question "<text>" --option "<label>[=<picture>]" --option … [--recommend <n>] [--many]',
  example: 'review ask 12 --question "Which look?" --option "Dusk=a.png" --option "Dawn=b.png" --recommend 1',
  flags: {
    ...GAME_FLAG,
    question: { type: 'string', help: 'one question in plain words' },
    option: { type: 'string', multiple: true, help: 'a choice, 2 to 12 times; =file adds a png, jpg or webp' },
    recommend: { type: 'number', help: 'the number of the option you would take, from 1' },
    many: { type: 'boolean', default: false, help: 'the owner may like more than one' },
    blocking: { type: 'boolean', default: false, help: 'your work stops until this is answered' },
  },
  async run(ctx, args, flags) {
    const options = ((flags.option as string[] | undefined) ?? []).map((text) => optionOf(ctx, text));
    const question = String(flags.question ?? '').trim();
    const recommend = flags.recommend as number | undefined;
    if (!question || options.length < 2 || options.length > 12 || options.some(({ label }) => !label))
      throw new UsageError('it takes a --question and 2 to 12 --option, each with a label', 'gm help review ask');
    if (recommend !== undefined && (recommend < 1 || recommend > options.length))
      throw new UsageError('--recommend takes the number of an option, from 1', 'gm help review ask');
    if (options.some(({ file }) => file) && !options.every(({ file }) => file))
      throw new UsageError('some options have no picture', 'give every option a picture, or none');
    const { number, path } = await ticketOf(ctx, 'review ask', args, flags.game);
    const pictures = new Map<string, string>();
    for (const file of new Set(options.flatMap((option) => option.file ?? []))) {
      const upload = { bytes: readFileSync(file), type: TYPES[extname(file).toLowerCase()]!, name: basename(file) };
      const stored = good<{ id: string }>(
        await userRequest(ctx, `${path}/conversation/uploads`, { file: upload, timeoutMs: 120_000 }),
      );
      pictures.set(file, stored.id);
    }
    const body = {
      requestId: randomUUID(),
      question,
      options: options.map(({ label, file }) => ({ label, ...(file ? { picture: pictures.get(file) } : {}) })),
      ...(recommend ? { recommend } : {}),
      pick: flags.many ? 'many' : 'one',
      blocking: flags.blocking === true,
    };
    const { id } = good<{ id: string }>(await userRequest(ctx, `${path}/reviews`, { body }));
    const next = `gm review answer ${number} ${id}${sameGame(flags.game)} --wait 600`;
    ctx.out(ctx.json ? JSON.stringify({ id, next }) : `asked; for the answer: ${next}`);
    return EXIT.ok;
  },
};
