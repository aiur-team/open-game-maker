import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** The host setup names the commit service's file `ogm-commit.env`; `ogm-env-init commit` writes `commit.env`. */
const NAMES = ['ogm-commit.env', 'commit.env'];

export function commitEnvFile(directory: string): string {
  const files = NAMES.map((name) => join(directory, name));
  return files.find((file) => existsSync(file)) ?? files[0]!;
}

export const missingPolicy = (commitFile: string) =>
  `commit policy configuration unavailable: set OGM_DATA_DIR or OGM_BLOCKLIST_FILE in ${commitFile}`;

export const missingBlocklist = (file: string, commitFile: string) =>
  `blocklist unavailable: ${file} does not exist. Write it with \`OGM_BLOCKLIST_FILE=${file} gm packs blocklist\`, or set OGM_BLOCKLIST_FILE in ${commitFile} to an existing list.`;
