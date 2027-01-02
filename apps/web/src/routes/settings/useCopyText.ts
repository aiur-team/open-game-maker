import { useEffect, useRef, useState } from 'react';

/** Copies a text and says so for a moment. Without the clipboard the text is selected, ready to copy by hand. */
export function useCopyText(text: string, alreadyCopied = false) {
  const [copied, setCopied] = useState(false);
  const textRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => setCopied(alreadyCopied), [text, alreadyCopied]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const select = () => {
    if (textRef.current) window.getSelection()?.selectAllChildren(textRef.current);
  };
  const copy = () => {
    if (!navigator.clipboard) return select();
    navigator.clipboard.writeText(text).then(() => setCopied(true), select);
  };
  return { textRef, copy, word: copied ? 'Copied' : 'Copy' };
}
