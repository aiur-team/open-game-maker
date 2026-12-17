import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * Kevin 2026-12-17: "we should have removed every concept of "Family" from the app. it should just map to whoever has
 * play access to the game." Accounts are player, maker or admin, and access is Hide, Play or Edit per game. Style,
 * font and pack families are a different word and stay.
 */
const root = fileURLToPath(new URL('../../..', import.meta.url));

/* Records of past decisions and the retired schema keep their history; the spec carries a superseded note. */
const HISTORY = [
  ':!docs/research',
  ':!docs/plans',
  ':!docs/handoff',
  ':!docs/spec',
  ':!packages/db/migrations',
  ':!packages/db/test',
  ':!skills/vendor',
  ':!**/vendor/**',
  /* Asserts the retired /families routes stay gone. */
  ':!services/api/test/accounts.test.ts',
  ':!packages/policy/test/no-family-access.test.ts',
];

/* Retired access vocabulary: family members, roles, scopes, invites and budgets, and a person's family. */
const ACCESS_WORDING = [
  String.raw`\bfamil(y|ies)[- ](members?|players?|admins?|owners?|invites?|invitations?|accounts?|only|scope|budgets?|catalog(ue)?|sessions?|roles?|membership|games?)\b`,
  /* A game's own story may say "your family"; the access sense is the operator's or a creator's family. */
  String.raw`\b(my|our|kevin['’]s|creator['’]s|caller['’]s|join(ing)? the|private) famil(y|ies)\b`,
  String.raw`\bfamilies (see|play)\b`,
  String.raw`(api/v1|['"\x60 ])/families\b`,
].join('|');

function grep(pattern: string, paths: readonly string[]): string[] {
  try {
    return execFileSync('git', ['grep', '-n', '-I', '-i', '-P', pattern, '--', ...paths], {
      cwd: root,
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean);
  } catch (error) {
    /* git grep exits 1 when nothing matches. */
    if ((error as { status?: number }).status === 1) return [];
    throw error;
  }
}

describe('no family access concept', () => {
  it('leaves no family access wording in code, UI, docs, skills or preferences', () => {
    const paths = ['apps', 'services', 'packages', 'skills', 'preferences', 'docs', 'ops', 'AGENTS.md', ...HISTORY];
    expect(grep(ACCESS_WORDING, paths)).toEqual([]);
  }, 60_000);

  it('shows no family wording in web app text', () => {
    /* A quoted phrase or JSX text naming a family; single-word ids such as the New Game `family` step are code. */
    const text = String.raw`'[^'\n=()]*\s[^'\n=()]*\bfamil(y|ies)\b[^'\n=()]*'|"[^"\n=()]*\s[^"\n=()]*\bfamil(y|ies)\b[^"\n=()]*"|>[^<{}\n]*\bfamil(y|ies)\b[^<{}\n]*<`;
    expect(grep(text, ['apps/web/src/**.ts', 'apps/web/src/**.tsx', ':!**/*.test.*'])).toEqual([]);
  }, 60_000);

  it('catches the retired wording it guards against', () => {
    /* A pattern that matches nothing would pass forever; prove it still recognises the old access phrases. */
    const pattern = new RegExp(ACCESS_WORDING, 'iu');
    for (const phrase of [
      'Only family members may play',
      'a family-only game',
      'Invite to my family',
      'GET /api/v1/families',
    ])
      expect(pattern.test(phrase), phrase).toBe(true);
    for (const phrase of [
      'pick a style family',
      'the font family',
      'another family of packs',
      "from './families.js'",
      'Rescue your family',
    ])
      expect(pattern.test(phrase), phrase).toBe(false);
  });
});
