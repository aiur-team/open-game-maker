import type { AiurComposer } from '@aiur/conversation';
import { MAX_CHAT_ATTACHMENTS } from '@ogm/contracts/browser';
import { attachmentType, isLargeTextPaste } from './attachments';

export function bindComposerAttachments(element: AiurComposer, input: HTMLTextAreaElement, pastedText: WeakSet<File>) {
  const picker = element.shadowRoot?.querySelector<HTMLInputElement>('input[type="file"]');
  if (!picker) return;
  const accepted = (files: File[]) =>
    files
      .filter((file) => file.size > 0 && attachmentType(file))
      .slice(0, Math.max(0, MAX_CHAT_ATTACHMENTS - element.attachments.length));
  const assign = (files: File[]) => {
    const transfer = new DataTransfer();
    files.forEach((file) => transfer.items.add(file));
    picker.files = transfer.files;
  };
  const select = (event: Event) => {
    if (element.disabled) {
      event.stopImmediatePropagation();
      picker.value = '';
      return;
    }
    const files = Array.from(picker.files ?? []);
    const allowed = accepted(files);
    if (allowed.length === files.length) return;
    if (allowed.length > 0) assign(allowed);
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
    assign(files);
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
