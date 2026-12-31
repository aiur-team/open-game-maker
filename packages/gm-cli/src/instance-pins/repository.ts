import { UsageError } from '../command.js';

const REPOSITORY = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/u;

export function repositoryName(value: unknown, flag: string, command: string): string {
  if (typeof value !== 'string' || !REPOSITORY.test(value))
    throw new UsageError(`${flag} <owner/name> is required`, `gm help ${command}`);
  return value;
}

/** The host signs in with its own git credentials; the address carries none. */
export const cloneAddress = (repository: string): string => `https://github.com/${repository}.git`;
