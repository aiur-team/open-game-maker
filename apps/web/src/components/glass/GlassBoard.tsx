import type { ButtonHTMLAttributes } from 'react';
import './glass-board.css';

/**
 * Board ports (skills/gm-core/references/design-port.md): a screen copied from its Claude Design board keeps the
 * board's markup and class names inside an `.ogm-board` root, styled by glass-board.css (the canvas's glass.css). A
 * board button is a plain button whose look comes only from those classes (`orb sm`, `row`, `rs-more`…).
 */
export function GlassBoardButton({ type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} {...props} />;
}
