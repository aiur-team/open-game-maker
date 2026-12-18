import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { appendFileSync } from 'node:fs';
import process from 'node:process';

// Each entry excludes one project/test pair from the blocking pass.
const quarantine = [
  ['desktop', 'admin.spec.ts', 'persists confirmed admin changes, retries failures, and refetches their views', 3076],
  ['desktop', 'asset-scope.spec.ts', 'artist cards still share a row above the compact breakpoint', 3077],
  ['desktop', 'ui-library.spec.ts', 'opens a collection from its deep link for an admin', 3078],
  ['desktop', 'ui-library.spec.ts', 'uses the shared rim on tinted cards as well as ordinary cards', 3079],
  [
    'desktop',
    'games-background.spec.ts',
    'resumes three games-list glows after closing a spotlight, restoring motion, and reloading',
    3383,
  ],
  [
    'desktop',
    'app-switch-pause.spec.ts',
    'a tab reloaded in the background comes back paused where the player left it',
    3351,
  ],
  ['desktop', 'multiplayer-pause.spec.ts', 'two SDK clients stop and resume on the same per-seat tick', 3352],
  [
    'desktop',
    'room-play-system.spec.ts',
    'a play-only guest can ready and start a published room from a shell invite',
    'flake ticket pending',
  ],
  [
    'desktop',
    'new-game-parity.spec.ts',
    'Summary groups wanted and unwanted choices on the dark canvas',
    'flake ticket pending',
  ],
  ['phone', 'admin.spec.ts', 'walks Settings, Admin and Users across portrait and landscape', 3081],
];
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pattern = quarantine
  .map(([project, file, title]) => `^${escapeRegex(project)} ${escapeRegex(file)} ${escapeRegex(title)}$`)
  .join('|');
const run = (...args) => spawnSync('pnpm', ['exec', 'playwright', 'test', ...args], { stdio: 'inherit' });
const blocking = run('--grep-invert', pattern);
// Keep traces from both passes when later Playwright runs clear their output directories.
const quarantined = run(
  '--grep',
  pattern,
  '--pass-with-no-tests',
  '--global-timeout',
  '300000',
  '--output',
  'quarantine/test-results',
);
const outcome =
  quarantined.status === 0
    ? 'completed without reported failures'
    : `failed (exit ${quarantined.status ?? 'unavailable'})`;
const summary = `### Quarantined browser tests in this shard: ${outcome}\n\nTracked across all shards:\n\n${quarantine
  .map(
    ([project, , title, issue]) =>
      `- ${project}: ${title} (${typeof issue === 'number' ? `[#${issue}](https://github.com/its-everdred/open-game-maker/issues/${issue})` : issue})`,
  )
  .join('\n')}\n`;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) {
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  } catch (error) {
    console.error('Could not write quarantine summary:', error);
  }
}
process.exitCode = blocking.status ?? 1;
