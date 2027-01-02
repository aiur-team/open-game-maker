import type { ChangeNote } from '@ogm/contracts/browser';

import { ApiError } from '../../../lib/api/client';
import type { PublishPreview } from './api';

type Changelog = { summary: string; items: readonly ChangeNote[] };

/** Whether the summary is only the first change once more, as the server makes it. The dialog then shows it once. */
const repeatsFirst = ({ summary, items }: Changelog) => items[0]?.text === summary;

export function changelogText(changelog: Changelog): string {
  const texts = changelog.items.map(({ text }) => text);
  return [...(repeatsFirst(changelog) ? [] : [changelog.summary]), ...texts].filter(Boolean).join('\n\n');
}

export function changelogFromText(text: string, original: Changelog) {
  if (text === changelogText(original)) return { summary: original.summary, items: [...original.items] };
  const originalItems = original.items.map(({ text: item }) => item).join('\n\n');
  if (originalItems && text.endsWith(`\n\n${originalItems}`))
    return { summary: text.slice(0, -originalItems.length - 2).trim(), items: [...original.items] };
  const all = text.trim().split(/\r?\n[ \t]*\r?\n/u);
  const [summary = ''] = all;
  const blocks = repeatsFirst(original) ? all : all.slice(1);
  const texts = blocks.map((block) => block.trim().replace(/^[-•]\s*/u, '')).filter(Boolean);
  const used = new Set<number>();
  const items = texts.map((line, index) => {
    let position = original.items.findIndex((item, itemIndex) => item.text === line && !used.has(itemIndex));
    if (
      position < 0 &&
      texts.length === original.items.length &&
      original.items[index] &&
      !used.has(index) &&
      !texts.includes(original.items[index]!.text)
    )
      position = index;
    if (position < 0) return { kind: 'change' as const, text: line };
    used.add(position);
    return { ...original.items[position]!, text: line };
  });
  return { summary: summary.trim(), items };
}

/** "Music added: about 84 MB", with the limit once the picked songs no longer fit in one release. */
export function musicText({ added, total, limit, estimated }: NonNullable<PublishPreview['music']>): string {
  const mb = (bytes: number) => `${Math.ceil(bytes / 1024 / 1024)} MB`;
  const size = `Music added: ${estimated ? 'about ' : ''}${mb(added)}`;
  if (total <= limit) return size;
  return `${size}, ${total > added ? `${mb(total)} in all, ` : ''}limit ${mb(limit)}`;
}

const MISSING = {
  offer_waiting: 'An offer you merged is still being added to the game’s files. Try again in a few minutes.',
  offer_clashes: 'An offer you merged clashes with newer code. Settle that in Versions first.',
  offer_needs_build: 'An offer you merged brought new code or assets. They need a new build before this can go live.',
};
/** What a merged offer still needs before this can be published. */
export const missingText = (missing: PublishPreview['missing']) => missing && MISSING[missing];

const LATER = 'Could not publish now. Your changes are kept in the draft.';

/** Whether the list of changes on screen is no longer what would be published. */
export function isListOutdated(error: unknown): boolean {
  if (!(error instanceof ApiError) || !error.body || typeof error.body !== 'object') return false;
  return 'error' in error.body && ['design_superseded', 'pointer_moved'].includes(String(error.body.error));
}

export function releaseErrorMessage(error: unknown, fallback = 'Release failed'): string {
  if (!(error instanceof ApiError)) return error instanceof Error ? error.message : fallback;
  const reasons = refusals(error.body);
  if (reasons.includes('game changed since the build'))
    return 'The game has changed since this version was built. Your changes go live with the next one.';
  if (reasons.length) {
    const more = new Set(reasons).size - 1;
    return `This version can’t go live: ${reasons[0]}${more ? `, and ${more} more` : ''}.`;
  }
  if (error.body && typeof error.body === 'object' && 'error' in error.body) {
    const messages: Record<string, string> = {
      ...MISSING,
      invalid_release_version: 'The current release version is invalid. Repair it before publishing.',
      release_notes_missing: 'This build needs release notes. Rebuild it before publishing.',
      release_notes_invalid: 'The release notes could not be read. Rebuild this version and try again.',
      release_notes_stale: 'The release changed while this build was prepared. Rebuild it and try again.',
      design_superseded: 'The game changed while you were saving. Look at the list again.',
      pointer_moved: 'Another version went live meanwhile.',
      build_superseded: 'There is a newer version of the game. Open the editor again, then save.',
      release_check_required: 'Being checked. Publish it again once the check has passed.',
      input_check_required:
        'Being played with touch, mouse, keyboard and controller. Publish it again once it has passed.',
      input_check_failed: `Not everybody could play this version${faults(error.body)}`,
      release_check_failed: 'This version failed its check, so it can’t go live.',
      artifact_missing: 'The files of this version are gone, so it can’t go live again.',
      scene_pool_too_large: 'The scenes players get are too large for one version. Take some out of the pool.',
      build_too_old: 'This version is too old to go live again.',
      commit_unavailable: LATER,
      rights_check_unavailable: LATER,
    };
    const code = error.body.error;
    if (typeof code === 'string' && messages[code]) return messages[code];
  }
  if (typeof error.body === 'string' && error.body !== '') return error.body;
  const { error: code, rule } = (error.body ?? {}) as { error?: unknown; rule?: unknown };
  const detail = [rule, code].find((text) => typeof text === 'string');
  return detail ? `${fallback}: ${String(detail).replaceAll('_', ' ')}.` : fallback;
}

/** The first ways of playing that failed. */
function faults(body: object): string {
  const { faults } = body as { faults?: string[] };
  return faults?.length ? `: ${faults.slice(0, 2).join('. ')}.` : '.';
}

/** Whether the build has not passed its input check, which looking at the live release again would not change. */
export function isInputRefusal(error: unknown): boolean {
  const code = error instanceof ApiError && (error.body as { error?: unknown } | null)?.error;
  return typeof code === 'string' && code.startsWith('input_check_');
}

/** Whether the server lets this person, the instance's owner, publish without a passed input check (#4531). */
export function mayOverrideInputs(error: unknown): boolean {
  return error instanceof ApiError && (error.body as { mayOverride?: unknown } | null)?.mayOverride === true;
}

/** Why the release gate, or the check of the assets' rights, refused a version. */
function refusals(body: unknown): string[] {
  const { verdict, rights } = (body ?? {}) as {
    verdict?: { reasons?: { detail: string }[] };
    rights?: { detail: string }[];
  };
  return [...(verdict?.reasons ?? []), ...(Array.isArray(rights) ? rights : [])].map(({ detail }) => detail);
}
