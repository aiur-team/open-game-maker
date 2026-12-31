#!/usr/bin/env node
/**
 * The safety net of #4682, run by `.claude/settings.json` on every prompt: when a session's first prompt names a ticket
 * and no launcher put `gm skills preload` into it, this hands over the skills of the ticket's roles. Claude Code cuts
 * what a hook returns at 10,000 characters, so a skill that doesn't fit is named with its file.
 *
 * It never stops a prompt: whatever goes wrong, it says so and exits 0.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

import {
  gh,
  preloadText,
  PreloadError,
  readAreas,
  readLabelAliases,
  readRoles,
  readTicket,
  ROOT,
  skillsConfig,
} from './core.mjs';

const MAX_BYTES = 10_000;
/* The settings end the hook after 5 s; it has to answer before that. */
const GITHUB_MS = 3_500;
const REPOSITORY = 'open-game-maker';

/** The first ticket a prompt names: `#12`, `ticket 12`, a link to this repository's issue, or nothing but a number. */
function ticketIn(prompt) {
  const found =
    /^\s*(\d{1,6})\s*$/.exec(prompt) ??
    /\b(?:ticket|issue)s?:?\s+#?(\d{1,6})\b/i.exec(prompt) ??
    new RegExp(`/${REPOSITORY}/issues/(\\d{1,6})\\b`).exec(prompt) ??
    /(?<![\w/&#-])#(\d{1,5})\b/.exec(prompt);
  return found && Number(found[1]) > 0 ? Number(found[1]) : null;
}

const answered = (path) => Boolean(path) && existsSync(path) && /"type":\s*"assistant"/.test(readFileSync(path, 'utf8'));

function find(skill) {
  const shown = [`skills/${skill}/SKILL.md`, `.claude/skills/${skill}/SKILL.md`].find((path) =>
    existsSync(join(ROOT, path)),
  );
  return shown && { file: join(ROOT, shown), shown };
}

async function textFor(number) {
  let ticket;
  try {
    ticket = await readTicket(gh(GITHUB_MS), number);
  } catch {
    return `The skills for #${number} are not loaded: GitHub could not be reached. Read skills/gm-core/SKILL.md, then pick the ticket's roles in skills/gm-core/references/roles.md and read their skills first.`;
  }
  if (!ticket) return '';
  try {
    return preloadText({
      labels: ticket.labels,
      ticket: number,
      config: skillsConfig(readRoles()),
      old: readLabelAliases(),
      areas: readAreas(),
      find,
      maxBytes: MAX_BYTES,
    });
  } catch (error) {
    if (!(error instanceof PreloadError)) throw error;
    return `The skills for #${number} are not loaded: ${error.message}. Read skills/gm-core/SKILL.md, then pick the ticket's roles there and read their skills first.`;
  }
}

try {
  const { prompt = '', transcript_path: transcript } = JSON.parse(readFileSync(0, 'utf8'));
  const number = /^Skills preloaded for /m.test(prompt) ? null : ticketIn(prompt);
  const additionalContext = number && !answered(transcript) ? await textFor(number) : '';
  if (additionalContext)
    process.stdout.write(
      JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } }),
    );
} catch (error) {
  process.stderr.write(`preload-hook: ${error.message}\n`);
}
