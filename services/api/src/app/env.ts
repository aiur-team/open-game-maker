import { homedir } from 'node:os';
import { join } from 'node:path';

import { ConfigError, loadEnv } from '@ogm/config';

export const API_HOST = '127.0.0.1';
const hostTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export const apiEnvSpec = {
  OGM_API_PORT: { kind: 'port' },
  OGM_PUBLIC_API_PORT: { kind: 'port' },
  AIUR_API_URL: { kind: 'url', required: false },
  AIUR_API_TOKEN: { kind: 'secret', required: false },
  OGM_CORE_PC_AIUR_URL: { kind: 'url', required: false },
  OGM_CORE_PC_AIUR_TOKEN: { kind: 'secret', required: false },
  OGM_CORE_PC_REPO: { kind: 'string', required: false },
  OGM_CORE_BUMP_CORE_REPO: { kind: 'string', required: false },
  OGM_ANALYTICS_RETENTION_DAYS: { kind: 'int', default: '90' },
  OGM_CREATOR_JOB_LIMIT: { kind: 'int', default: '1' },
  OGM_DEFAULT_DAILY_ALLOWANCE_MICROUSD: { kind: 'int', default: '5000000' },
  OGM_TESTER_NEW_GAMES_PER_DAY: { kind: 'int', default: '1' },
  OGM_NEW_GAME_PLAN_TICKET_LIMIT: { kind: 'int', default: '1' },
  OGM_RESET_ZONE_DEFAULT: { kind: 'string', default: hostTimeZone },
  OGM_INTAKE_DIR: { kind: 'path', required: false },
  OGM_REPORT_BUNDLE_MAX_BYTES: { kind: 'int', default: '2097152' },
  OGM_BLOB_PUT_MAX_BYTES: { kind: 'int', default: '67108864' },
  OGM_DATA_DIR: { kind: 'path' },
  OGM_GAMES_ROOT: { kind: 'path', required: false },
  OGM_NEW_GAME_LOGO_WORKSPACE: { kind: 'path', required: false },
  OGM_ASSETS_ROOT: { kind: 'path', required: false },
  OGM_GAMES_ORIGIN: { kind: 'url' },
  OGM_INTERNAL_TOKEN: { kind: 'secret' },
  OGM_ARTIFACT_PROOF_SECRET: { kind: 'secret', required: false },
  OGM_ASSET_WATCH_TOKEN: { kind: 'secret', required: false },
  OGM_JOB_TOKEN_SECRET: { kind: 'secret' },
  OGM_BLOB_ROOT: { kind: 'path' },
  OGM_BLOB_SIGNING_KEY: { kind: 'secret' },
  OGM_PUBLIC_ORIGIN: { kind: 'url' },
  OGM_APP_ORIGIN: { kind: 'url' },
  OGM_ROOMS_INTERNAL_URL: { kind: 'url' },
  OGM_ROOMS_INTERNAL_SECRET: { kind: 'secret' },
  OGM_WS_TOKEN_SECRET: { kind: 'secret' },
  OGM_COMMIT_INTERNAL_URL: { kind: 'url' },
  OGM_COMMIT_SERVICE_TOKEN: { kind: 'secret' },
  OGM_GAME_TEMPLATE_REF: { kind: 'string', default: 'game-2d@1' },
  // The one implementation repository this instance keeps its games in, as `owner/repository`.
  OGM_INSTANCE_REPO: { kind: 'string' },
  OGM_QA_INSTANCE_REPO: { kind: 'string', required: false },
  OGM_QA_AIUR_RELEASE_DIR: { kind: 'path', required: false },
  OGM_INSTANCE_OWNER_ID: { kind: 'string', required: false },
  OGM_BUILDER_BOT_TOKEN: { kind: 'secret' },
  OGM_BUILDER_BOT_LOGIN: { kind: 'string' },
  OGM_INTAKE_GITHUB_TOKEN: { kind: 'secret' },
  OGM_INTAKE_BOT_LOGIN: { kind: 'string' },
  OGM_INTAKE_SWEEP_SECONDS: { kind: 'int', default: '60' },
  OGM_VAPID_KEY_FILE: { kind: 'path', default: join(homedir(), '.config', 'ogm', 'env', 'ogm-api.vapid.json') },
  // The host-wide fal ledger that skills/gm-sprite-forge/scripts/fal3d.py books every call in (#1217).
  OGM_FAL_LEDGER: { kind: 'path', default: join(homedir(), '.local', 'share', 'ogm', 'fal-ledger.json') },
  // One line per production Netlify deploy, appended by apps/web/tools/deploy.sh; Energy counts its credits.
  OGM_NETLIFY_DEPLOY_LOG: {
    kind: 'path',
    default: join(homedir(), '.local', 'share', 'ogm', 'netlify-deploys.log'),
  },
  // The voice host's env file; Energy reads its ElevenLabs key to show the character quota.
  OGM_VOICE_ENV_FILE: { kind: 'path', default: join(homedir(), '.config', 'ogm', 'env', 'voice-host.env') },
  OGM_VAPID_SUBJECT: { kind: 'string' },
  OGM_VOICE_TOKEN_SECRET: { kind: 'secret', required: false },
  OGM_VOICE_WS_URL: { kind: 'string', required: false },
  OGM_VOICE_HOST_INTERNAL_URL: { kind: 'url', required: false },
  OGM_VOICE_INTERNAL_SECRET: { kind: 'secret', required: false },
  OGM_NARRATION_CONCURRENCY: { kind: 'int', default: '2' },
  OGM_BUILDER_WORKSPACES_ROOT: { kind: 'path', required: false },
  OGM_CHAT_POLL_MS: { kind: 'int', default: '10000' },
  OGM_COMMAND_POLL_MS: { kind: 'int', default: '5000' },
  // How long a New Game design Command may stay open before its recommended option answers it (default 5 minutes).
  OGM_DESIGN_DEFAULT_MS: { kind: 'int', default: '300000' },
  // How many queued product questions offer the creator a quick voice chat (#612).
  OGM_VOICE_QUESTIONS_AT: { kind: 'int', default: '5' },
  OGM_ARTIFACT_RELEASE_GATE: { kind: 'bool', required: false },
  OGM_GAME_RELEASE_CHECK: { kind: 'bool', required: false },
  OGM_REQUIRE_GAME_GRANTS: { kind: 'bool', required: false },
  OGM_ENFORCE_FRAME_ASSET_AUTH: { kind: 'bool', required: false },
} as const;

export function loadApiEnv(source?: Record<string, string | undefined>) {
  const env = loadEnv('api', apiEnvSpec, source);
  if (env.OGM_ENFORCE_FRAME_ASSET_AUTH && !env.OGM_ARTIFACT_PROOF_SECRET) {
    throw new ConfigError('api', ['OGM_ARTIFACT_PROOF_SECRET'], []);
  }
  if (env.OGM_PUBLIC_API_PORT === env.OGM_API_PORT) {
    throw new ConfigError('api', [], [{ name: 'OGM_PUBLIC_API_PORT', reason: 'must differ from OGM_API_PORT' }]);
  }
  if (env.OGM_CREATOR_JOB_LIMIT < 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_CREATOR_JOB_LIMIT', reason: 'must be a non-negative integer' }]);
  }
  if (env.OGM_TESTER_NEW_GAMES_PER_DAY <= 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_TESTER_NEW_GAMES_PER_DAY', reason: 'must be a positive integer' }]);
  }
  if (env.OGM_NEW_GAME_PLAN_TICKET_LIMIT <= 0) {
    throw new ConfigError(
      'api',
      [],
      [{ name: 'OGM_NEW_GAME_PLAN_TICKET_LIMIT', reason: 'must be a positive integer' }],
    );
  }
  if (env.OGM_ANALYTICS_RETENTION_DAYS <= 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_ANALYTICS_RETENTION_DAYS', reason: 'must be a positive integer' }]);
  }
  // The voice host's HMAC issuer refuses a shorter key, so tokens minted with one would never verify.
  if (env.OGM_VOICE_TOKEN_SECRET !== undefined && Buffer.byteLength(env.OGM_VOICE_TOKEN_SECRET) < 32) {
    throw new ConfigError('api', [], [{ name: 'OGM_VOICE_TOKEN_SECRET', reason: 'shorter than 32 bytes' }]);
  }
  if (env.OGM_VOICE_WS_URL !== undefined) {
    try {
      const protocol = new URL(env.OGM_VOICE_WS_URL).protocol;
      if (protocol !== 'ws:' && protocol !== 'wss:') throw new Error('wrong protocol');
    } catch {
      throw new ConfigError('api', [], [{ name: 'OGM_VOICE_WS_URL', reason: 'must be a ws or wss URL' }]);
    }
  }
  if (env.OGM_DEFAULT_DAILY_ALLOWANCE_MICROUSD <= 0) {
    throw new ConfigError(
      'api',
      [],
      [{ name: 'OGM_DEFAULT_DAILY_ALLOWANCE_MICROUSD', reason: 'must be a positive integer' }],
    );
  }
  if (env.OGM_COMMAND_POLL_MS <= 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_COMMAND_POLL_MS', reason: 'must be a positive integer' }]);
  }
  if (env.OGM_DESIGN_DEFAULT_MS <= 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_DESIGN_DEFAULT_MS', reason: 'must be a positive integer' }]);
  }
  if (env.OGM_VOICE_QUESTIONS_AT <= 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_VOICE_QUESTIONS_AT', reason: 'must be a positive integer' }]);
  }
  if (env.OGM_INTAKE_SWEEP_SECONDS <= 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_INTAKE_SWEEP_SECONDS', reason: 'must be a positive integer' }]);
  }
  if (
    env.AIUR_API_URL !== undefined &&
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(env.AIUR_API_URL).hostname)
  ) {
    throw new ConfigError('api', [], [{ name: 'AIUR_API_URL', reason: 'must be a loopback URL' }]);
  }
  if (
    env.OGM_CORE_PC_AIUR_URL !== undefined &&
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(env.OGM_CORE_PC_AIUR_URL).hostname)
  ) {
    throw new ConfigError('api', [], [{ name: 'OGM_CORE_PC_AIUR_URL', reason: 'must be a loopback URL' }]);
  }
  if ((env.OGM_CORE_PC_AIUR_URL === undefined) !== (env.OGM_CORE_PC_AIUR_TOKEN === undefined)) {
    throw new ConfigError('api', ['OGM_CORE_PC_AIUR_URL', 'OGM_CORE_PC_AIUR_TOKEN'], []);
  }
  const voiceUrl = env.OGM_VOICE_HOST_INTERNAL_URL;
  if (voiceUrl !== undefined && !['127.0.0.1', 'localhost'].includes(new URL(voiceUrl).hostname)) {
    throw new ConfigError('api', [], [{ name: 'OGM_VOICE_HOST_INTERNAL_URL', reason: 'must be a loopback URL' }]);
  }
  if (voiceUrl !== undefined && env.OGM_VOICE_INTERNAL_SECRET === undefined) {
    throw new ConfigError('api', ['OGM_VOICE_INTERNAL_SECRET'], []);
  }
  if (env.OGM_NARRATION_CONCURRENCY <= 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_NARRATION_CONCURRENCY', reason: 'must be a positive integer' }]);
  }
  if (env.OGM_REPORT_BUNDLE_MAX_BYTES <= 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_REPORT_BUNDLE_MAX_BYTES', reason: 'must be a positive integer' }]);
  }
  if (env.OGM_BLOB_PUT_MAX_BYTES <= 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_BLOB_PUT_MAX_BYTES', reason: 'must be a positive integer' }]);
  }
  if (env.OGM_GAME_RELEASE_CHECK && !env.OGM_ARTIFACT_RELEASE_GATE) {
    throw new ConfigError(
      'api',
      [],
      [{ name: 'OGM_GAME_RELEASE_CHECK', reason: 'requires OGM_ARTIFACT_RELEASE_GATE; backfill and rehearse first' }],
    );
  }
  const configuredAllowance = loadEnv(
    'api',
    { OGM_DEFAULT_DAILY_ALLOWANCE_MICROUSD: { kind: 'int', required: false } },
    source,
  );
  return {
    ...env,
    defaultDailyAllowanceConfigured: configuredAllowance.OGM_DEFAULT_DAILY_ALLOWANCE_MICROUSD !== undefined,
  };
}
