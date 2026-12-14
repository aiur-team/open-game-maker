import { createHash } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { extname, join } from 'node:path';
import { CommandError, type GmContext } from './command.js';
import { ticketFor } from './ticket.js';

export function validateCommandMedia(source: string): void {
  try {
    const stat = statSync(source);
    if (!stat.isFile() || stat.size > 25 * 1024 * 1024)
      throw new CommandError('review media must be a file up to 25 MiB');
    const fd = openSync(source, 'r');
    try {
      readSync(fd, Buffer.alloc(1), 0, 1, 0);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if (error instanceof CommandError) throw error;
    throw new CommandError('review media cannot be read');
  }
}

/** Copy validated media into the ticket-scoped directory served by the Commands API. */
export async function stageCommandMedia(ctx: GmContext, root: string, source: string): Promise<string> {
  const ticket = await ticketFor(ctx);
  const canonicalRoot = realpathSync(root);
  const review = join(canonicalRoot, 'review');
  for (const directory of [review, join(review, ticket)]) {
    try {
      mkdirSync(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (!lstatSync(directory).isDirectory()) throw new CommandError('review directory must not contain symlinks');
    }
  }
  const directory = join(review, ticket);
  if (realpathSync(directory) !== directory) throw new CommandError('review directory must not contain symlinks');
  validateCommandMedia(source);
  const bytes = readFileSync(source);
  const name = `${createHash('sha256').update(bytes).digest('hex')}${extname(source).toLowerCase()}`;
  const destination = join(directory, name);
  try {
    writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const stat = lstatSync(destination);
    if (!stat.isFile() || stat.nlink !== 1 || !readFileSync(destination).equals(bytes))
      throw new CommandError('existing review media is unsafe or has different content');
  }
  return destination;
}
