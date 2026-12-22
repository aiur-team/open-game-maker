import type { ChangeNote } from '@ogm/contracts/browser';

import { ApiError } from '../../../lib/api/client';
import type { PublishPreview } from './api';

export function changelogText(changelog: { summary: string; items: readonly ChangeNote[] }): string {
  return [changelog.summary, ...changelog.items.map(({ text }) => text)].filter(Boolean).join('\n\n');
}

export function changelogFromText(text: string, original: { summary: string; items: readonly ChangeNote[] }) {
  if (text === changelogText(original)) return { summary: original.summary, items: [...original.items] };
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

export function releaseErrorMessage(error: unknown, fallback = 'Release failed'): string {
  if (!(error instanceof ApiError)) return error instanceof Error ? error.message : fallback;
  if (error.body && typeof error.body === 'object' && 'error' in error.body) {
    const messages: Record<string, string> = {
      invalid_release_version: 'The current release version is invalid. Repair it before publishing.',
      release_notes_missing: 'This build needs release notes. Rebuild it before publishing.',
      release_notes_invalid: 'The release notes could not be read. Rebuild this version and try again.',
      release_notes_stale: 'The release changed while this build was prepared. Rebuild it and try again.',
    };
    const code = error.body.error;
    if (typeof code === 'string' && messages[code]) return messages[code];
  }
  if (typeof error.body === 'string' && error.body !== '') return error.body;
  if (error.body !== undefined) {
    try {
      return JSON.stringify(error.body);
    } catch {
      return fallback;
    }
  }
  return fallback;
}
