import { join } from 'node:path';

import { loadEnv } from '@ogm/config';

import { parseRepository } from './platform-repo.js';

const commitSpec = {
  OGM_COMMIT_PORT: { kind: 'port' },
  OGM_COMMIT_SERVICE_TOKEN: { kind: 'secret' },
  OGM_INTERNAL_TOKEN: { kind: 'secret' },
  OGM_DATA_DIR: { kind: 'path' },
  OGM_BLOCKLIST_FILE: { kind: 'path', required: false },
  OGM_ASSETS_ROOT: { kind: 'path', required: false },
  OGM_API_INTERNAL_URL: { kind: 'url' },
  OGM_PLATFORM_ISSUE_REPO: { kind: 'string' },
  GITHUB_APP_ID: { kind: 'string' },
  GITHUB_APP_PRIVATE_KEY_PATH: { kind: 'path' },
  GITHUB_APP_CLIENT_ID: { kind: 'string', required: false },
  GITHUB_APP_CLIENT_SECRET: { kind: 'secret', required: false },
  OGM_GITHUB_WEBHOOK_SECRET: { kind: 'secret', required: false },
  OGM_BUILDER_BOT_LOGIN: { kind: 'string' },
  OGM_REPOSITORY_CREATE_TOKEN: { kind: 'secret', required: false },
} as const;

export type CommitConfig = {
  port: number;
  serviceToken: string;
  internalToken: string;
  dataDirectory: string;
  blocklistFile: string;
  assetsRoot: string | undefined;
  apiInternalUrl: string;
  platformIssueRepo: { owner: string; name: string };
  githubAppId: string;
  githubPrivateKeyPath: string;
  // Unset when the App was not given "Request user authorization (OAuth) during installation"; the ownership
  // route then answers 503 instead of accepting an unproven installation id.
  githubClientId: string | undefined;
  githubClientSecret: string | undefined;
  githubWebhookSecret: string | undefined;
  builderBotLogin: string;
  /** Creates a new game's repository when the instance belongs to a personal account; an organization needs none. */
  repositoryCreateToken: string | undefined;
};

export function loadCommitConfig(source?: Record<string, string | undefined>): CommitConfig {
  const values = loadEnv('commit', commitSpec, source);
  return {
    port: values.OGM_COMMIT_PORT,
    serviceToken: values.OGM_COMMIT_SERVICE_TOKEN,
    internalToken: values.OGM_INTERNAL_TOKEN,
    dataDirectory: values.OGM_DATA_DIR,
    blocklistFile: values.OGM_BLOCKLIST_FILE ?? join(values.OGM_DATA_DIR, 'blocklist.txt'),
    assetsRoot: values.OGM_ASSETS_ROOT,
    apiInternalUrl: values.OGM_API_INTERNAL_URL,
    platformIssueRepo: parseRepository(values.OGM_PLATFORM_ISSUE_REPO),
    githubAppId: values.GITHUB_APP_ID,
    githubPrivateKeyPath: values.GITHUB_APP_PRIVATE_KEY_PATH,
    githubClientId: values.GITHUB_APP_CLIENT_ID,
    githubClientSecret: values.GITHUB_APP_CLIENT_SECRET,
    githubWebhookSecret: values.OGM_GITHUB_WEBHOOK_SECRET,
    builderBotLogin: values.OGM_BUILDER_BOT_LOGIN,
    repositoryCreateToken: values.OGM_REPOSITORY_CREATE_TOKEN,
  };
}
