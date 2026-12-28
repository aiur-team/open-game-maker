import type { ChangeNote } from '@ogm/contracts/browser';

import { ApiError } from '../../../lib/api/client';
import type { PublishPreview } from './api';

/** The server sums a release up with its first note, which then reads as one line, not as two. */
const isFirstNote = ({ summary, items }: { summary: string; items: readonly ChangeNote[] }) =>
  items[0]?.text === summary;

export function changelogText(changelog: { summary: string; items: readonly ChangeNote[] }): string {
  const items = changelog.items.map(({ text }) => text);
  return [isFirstNote(changelog) ? '' : changelog.summary, ...items].filter(Boolean).join('\n\n');
}

export function changelogFromText(text: string, original: { summary: string; items: readonly ChangeNote[] }) {
  if (text === changelogText(original)) return { summary: original.summary, items: [...original.items] };
  if (isFirstNote(original)) {
    const [first = ''] = text.trim().split(/\r?\n[ \t]*\r?\n/u);
    const summary = first.replace(/^[-•]\s*/u, '');
    return changelogFromText(`${summary}\n\n${text.trim()}`, { summary: '', items: original.items });
  }
  const originalItems = original.items.map(({ text: item }) => item).join('\n\n');
  if (originalItems && text.endsWith(`\n\n${originalItems}`))
    return { summary: text.slice(0, -originalItems.length - 2).trim(), items: [...original.items] };
  const [summary = '', ...blocks] = text.trim().split(/\r?\n[ \t]*\r?\n/u);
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

const LATER = 'Could not publish now. Your changes are kept in the draft.';

/** Whether the list of changes on screen is no longer what would be published. */
export function isListOutdated(error: unknown): boolean {
  if (!(error instanceof ApiError) || !error.body || typeof error.body !== 'object') return false;
  return 'error' in error.body && ['design_superseded', 'pointer_moved'].includes(String(error.body.error));
}

export function releaseErrorMessage(error: unknown, fallback = 'Release failed'): string {
  if (!(error instanceof ApiError)) return error instanceof Error ? error.message : fallback;
  if (gateReasons(error.body).includes('game changed since the build'))
    return 'The game has changed since this version was built. Your changes go live with the next one.';
  if (error.body && typeof error.body === 'object' && 'error' in error.body) {
    const messages: Record<string, string> = {
      invalid_release_version: 'The current release version is invalid. Repair it before publishing.',
      release_notes_missing: 'This build needs release notes. Rebuild it before publishing.',
      release_notes_invalid: 'The release notes could not be read. Rebuild this version and try again.',
      release_notes_stale: 'The release changed while this build was prepared. Rebuild it and try again.',
      design_superseded: 'The game changed while you were saving. Look at the list again.',
      pointer_moved: 'Another version went live meanwhile.',
      build_superseded: 'There is a newer version of the game. Open the editor again, then save.',
      release_check_required: 'Being checked. Publish it again once the check has passed.',
      release_check_failed: 'This version failed its check, so it can’t go live.',
      artifact_missing: 'The files of this version are gone, so it can’t go live again.',
      build_too_old: 'This version is too old to go live again.',
      commit_unavailable: LATER,
      rights_check_unavailable: LATER,
    };
    const code = error.body.error;
    if (typeof code === 'string' && messages[code]) return messages[code];
  }
  if (typeof error.body === 'string' && error.body !== '') return error.body;
  const reasons = [...new Set(gateReasons(error.body))];
  const { rule } = (error.body ?? {}) as { rule?: unknown };
  if (typeof rule === 'string') reasons.push(rule);
  return reasons.length ? `${fallback}: ${reasons.join('; ').replace(/\.$/u, '')}.` : `${fallback}.`;
}

function gateReasons(body: unknown): string[] {
  type Reasons = { detail: string; path?: string }[];
  const { verdict, rights } = (body ?? {}) as { verdict?: { reasons?: Reasons }; rights?: Reasons };
  return (verdict?.reasons ?? rights ?? []).map(({ detail, path }) =>
    path && !detail.includes(path) ? `${detail} (${path})` : detail,
  );
}
