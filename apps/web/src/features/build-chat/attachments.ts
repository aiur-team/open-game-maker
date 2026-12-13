import {
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_TEXT_ATTACHMENT_BYTES,
  type ChatAttachment,
} from '@ogm/contracts/browser/creation';

import { api } from '../../lib/api/client';

const LARGE_PASTE_CHARACTERS = 1_500;
const LARGE_PASTE_LINES = 20;

const TEXT_BY_EXTENSION: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  json: 'application/json',
};
const TEXT_TYPES = new Set(Object.values(TEXT_BY_EXTENSION));

export type UploadAttachment = (jobId: string, file: File, type: string) => Promise<ChatAttachment>;

// The type to upload with, or null when the server would refuse the file. Browsers often leave `.md` untyped, so text
// files are recognised by extension too.
export function attachmentType(file: File): string | null {
  if (file.type.startsWith('image/')) return file.size <= MAX_IMAGE_ATTACHMENT_BYTES ? file.type : null;
  const extension = /\.([a-z]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  const type = TEXT_TYPES.has(file.type) ? file.type : extension ? TEXT_BY_EXTENSION[extension] : undefined;
  return type !== undefined && file.size <= MAX_TEXT_ATTACHMENT_BYTES ? type : null;
}

export function isLargeTextPaste(text: string): boolean {
  return text.length > LARGE_PASTE_CHARACTERS || text.split(/\r\n|\r|\n/).length > LARGE_PASTE_LINES;
}

export async function inlineTextAttachment(file: File): Promise<string> {
  return `${file.name}:\n${await file.text()}`;
}

export async function uploadChatAttachment(
  jobId: string,
  file: File,
  type: string,
  signal?: AbortSignal,
): Promise<ChatAttachment> {
  return api<ChatAttachment>(`/jobs/${encodeURIComponent(jobId)}/chat/attachments`, {
    method: 'POST',
    reauthenticate: true,
    headers: { 'content-type': type, 'x-file-name': encodeURIComponent(file.name) },
    body: file,
    signal,
  });
}
