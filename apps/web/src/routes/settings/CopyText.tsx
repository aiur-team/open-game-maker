import { useEffect, useRef, useState, type ReactNode } from 'react';

import { GlassButton } from '../../components/glass';

/** A text with the button that copies it. Without the clipboard the text is selected, ready to copy by hand. */
export function CopyText({
  text,
  alreadyCopied = false,
  focus = false,
  children,
}: {
  text: string;
  alreadyCopied?: boolean;
  /** Where the text takes the place of the control that had the focus. */
  focus?: boolean;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const textRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => setCopied(alreadyCopied), [alreadyCopied]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) actions.current?.querySelector('button')?.focus();
  }, [focus]);
  const select = () => {
    if (textRef.current) window.getSelection()?.selectAllChildren(textRef.current);
  };
  const copy = () => {
    if (!navigator.clipboard) return select();
    navigator.clipboard.writeText(text).then(() => setCopied(true), select);
  };
  return (
    <>
      <p ref={textRef}>{text}</p>
      <div className="settings-device-actions" ref={actions}>
        <GlassButton onClick={copy}>{copied ? 'Copied' : 'Copy'}</GlassButton>
        {children}
      </div>
    </>
  );
}
