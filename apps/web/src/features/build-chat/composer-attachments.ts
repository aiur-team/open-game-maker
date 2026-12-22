import type { AiurComposer, ComposerAttachment } from '@aiur/conversation';
import { MAX_CHAT_ATTACHMENTS } from '@ogm/contracts/browser';
import { attachmentType, isLargeTextPaste } from './attachments';

function assignFiles(picker: HTMLInputElement, files: readonly File[]) {
  const transfer = new DataTransfer();
  files.forEach((file) => transfer.items.add(file));
  picker.files = transfer.files;
}

const restoring = new WeakSet<AiurComposer>();

/** Restore the original files through the vendor's normal attachment adapter, even during confirmation. */
export function restoreComposerDraft(element: AiurComposer, text: string, attachments: ComposerAttachment[]) {
  element.clear();
  element.value = text;
  if (!attachments.length) return;
  const picker = element.shadowRoot?.querySelector<HTMLInputElement>('input[type="file"]');
  if (!picker) return;
  const originals = attachments.flatMap((attachment) =>
    attachment.file instanceof File ? [{ file: attachment.file, attachment }] : [],
  );
  assignFiles(
    picker,
    originals.map(({ file }) => file),
  );
  // The vendor calls its upload adapter synchronously from the picker change handler.
  // Reuse the submitted attachment objects so the host retains successful uploads by identity.
  const adapters = element.adapters;
  let index = 0;
  element.adapters = { ...adapters, upload: async () => originals[index++]!.attachment };
  restoring.add(element);
  try {
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  } finally {
    restoring.delete(element);
    element.adapters = adapters;
  }
}

export function bindComposerAttachments(element: AiurComposer, input: HTMLTextAreaElement, pastedText: WeakSet<File>) {
  const picker = element.shadowRoot?.querySelector<HTMLInputElement>('input[type="file"]');
  if (!picker) return;
  const accepted = (files: File[]) =>
    files
      .filter((file) => file.size > 0 && attachmentType(file))
      .slice(0, Math.max(0, MAX_CHAT_ATTACHMENTS - element.attachments.length));
  const select = (event: Event) => {
    if (element.disabled && !restoring.has(element)) {
      event.stopImmediatePropagation();
      picker.value = '';
      return;
    }
    const files = Array.from(picker.files ?? []);
    const allowed = accepted(files);
    if (allowed.length === files.length) return;
    if (allowed.length > 0) assignFiles(picker, allowed);
    else {
      event.stopImmediatePropagation();
      picker.value = '';
    }
  };
  const paste = (event: ClipboardEvent) => {
    if (element.disabled) return;
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const pastedFiles = Array.from(clipboard.items)
      .map((item) => (item.kind === 'file' ? item.getAsFile() : null))
      .filter((file): file is File => file !== null);
    const text = clipboard.getData('text/plain');
    const largeText = pastedFiles.length === 0 && isLargeTextPaste(text);
    const files = accepted(largeText ? [new File([text], 'pasted-text.txt', { type: 'text/plain' })] : pastedFiles);
    if (files.length === 0) return;
    event.preventDefault();
    assignFiles(picker, files);
    const assignedText = largeText ? picker.files?.[0] : undefined;
    if (assignedText) pastedText.add(assignedText);
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  };
  // Trim the native file selection before the vendor handles the change.
  picker.addEventListener('change', select, true);
  input.addEventListener('paste', paste);
  return () => {
    picker.removeEventListener('change', select, true);
    input.removeEventListener('paste', paste);
  };
}
