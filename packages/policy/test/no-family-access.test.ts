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

/* Retired access vocabulary: family members, roles, scopes, invites, budgets and caps, a person's family, the old routes. */
const ACCESS_WORDING = [
  String.raw`\bfamil(y|ies)[- ](members?|players?|admins?|owners?|invites?|invitations?|accounts?|only|scope|budgets?|catalog(ue)?|sessions?|roles?|membership|games?|or friends|or invite-only|visible|caps?|cost|unit|era|local|pass|shortcut|rows?|access|reset|slots?|calendar|gate)\b|\bfamily[- ]readers?\b|\bfamily reads\b`,
  String.raw`\b(my|our|kevin['’]s|creator['’]s|caller['’]s|join(ing)? the|private|across) famil(y|ies)\b|\bno families\b|\bno family(?=[:;).,]| \(| to join)`,
  String.raw`\bfamil(y|ies)['’]s? (games?|spend|reservation|private|instance|job|platform|own calendar)\b`,
  String.raw`\bfamilies (see|play)\b|\b(are|gone with) families\b|\b(maker for|scoped to) a family\b`,
  String.raw`(api/v1|['"\x60 ])/families\b`,
  String.raw`\b(asUser|useCreatorCommands)\(['"]family['"]|\x60family\x60 too`,
].join('|');

/* Web app text: a quoted phrase, template text or JSX text naming a family; one-word ids such as the New Game `family` step are code. */
const WEB_TEXT = [
  String.raw`'[^'\n=()]*\s[^'\n=()]*\bfamil(y|ies)\b[^'\n=()]*'`,
  String.raw`"[^"\n=()]*\s[^"\n=()]*\bfamil(y|ies)\b[^"\n=()]*"`,
  String.raw`\x60[^\x60\n\$\{\}]*\s[^\x60\n\$\{\}]*\bfamil(y|ies)\b[^\x60\n\$\{\}]*\x60`,
  String.raw`>[^<{}\n]*\bfamil(y|ies)\b[^<{}\n]*<`,
  /* A line of bare JSX text: three or more plain words, so code such as `return family` stays out. */
  String.raw`^(?=[^\n]*\bfamil(y|ies)\b)\s+[A-Za-z]+(?:[ \t]+[\w'’,.!?-]+){2,}[ \t]*$`,
].join('|');

function grep(pattern: string, paths: readonly string[]): string[] {
  try {
    return execFileSync('git', ['grep', '-n', '-I', '-i', '-P', pattern, '--', ...paths], {
      cwd: root,
      encoding: 'utf8',
      /* PCRE reads the curly apostrophe as UTF-8 only under a UTF-8 locale. */
      env: { ...process.env, LC_ALL: 'C.UTF-8' },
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
    expect(grep(WEB_TEXT, ['apps/web/src/**.ts', 'apps/web/src/**.tsx', ':!**/*.test.*'])).toEqual([]);
  }, 60_000);

  it('catches the retired wording it guards against', () => {
    /* A pattern that matches nothing would pass forever; prove it still recognises the old access phrases. */
    const pattern = new RegExp(ACCESS_WORDING, 'iu');
    for (const phrase of [
      'Only family members may play',
      'a family-only game',
      'Invite to my family',
      'GET /api/v1/families',
      'Accounts come from the allow list (no families).',
      "usable in this family's games",
      "another family's platform admin",
      'a family or invite-only game',
      'lists family-visible games',
      'retains a family cost cap',
      'converts to the family unit',
      'tells a family reader which build',
      "renderHook(() => useCreatorCommands('family'))",
    ])
      expect(pattern.test(phrase), phrase).toBe(true);
    for (const phrase of [
      'pick a style family',
      'the font family',
      'another family of packs',
      "from './families.js'",
      'Rescue your family',
      'a lockfile that has no family instead',
      'the style families read the collections',
    ])
      expect(pattern.test(phrase), phrase).toBe(false);
  });

  it('catches web app text naming a family', () => {
    const pattern = new RegExp(WEB_TEXT, 'imu');
    for (const phrase of [
      "label: 'Invite your family'",
      '<p>Family members</p>',
      'const note = `Shared with your family`;',
      '        Only your family can play this game.',
    ])
      expect(pattern.test(phrase), phrase).toBe(true);
    for (const phrase of [
      "step: 'family'",
      'fontFamily: "Inter"',
      'const label = `${family.name} set`;',
      '  // the menu family folder',
      '  return family',
    ])
      expect(pattern.test(phrase), phrase).toBe(false);
  });
});
