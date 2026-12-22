import type { ButtonHTMLAttributes, ComponentPropsWithRef } from 'react';
import './glass-board.css';
import './glass-board-controls.css';

/**
 * Board ports (skills/gm-core/references/design-port.md): a screen copied from its Claude Design board keeps the
 * board's markup and class names inside its board root (`.ogm-board`, or `g` for SignIn), styled by glass-board.css (the
 * canvas's glass.css). A board button is a plain button whose look comes only from those classes (`orb sm`, `row`,
 * `btn go lg`…).
 */
export function GlassBoardButton({ type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} {...props} />;
}

export function GlassBoardInput({ className, ...props }: ComponentPropsWithRef<'input'>) {
  return <input {...props} className={['input', className].filter(Boolean).join(' ')} />;
}
