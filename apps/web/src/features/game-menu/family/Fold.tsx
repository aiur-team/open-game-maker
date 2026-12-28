import type { CSSProperties, ReactNode } from 'react';
import { GlassMenuItem } from '../../../components/glass';
import { Icon } from '../../../components/Icon';

/** A row that opens its actions in place. */
export function Fold({
  open,
  onToggle,
  icon,
  tint,
  title,
  sub,
  children,
}: {
  open: boolean;
  onToggle(): void;
  icon?: string;
  tint?: string;
  title: ReactNode;
  sub?: string;
  children: ReactNode;
}) {
  return (
    <div className="mf-fold">
      <GlassMenuItem aria-expanded={open} onClick={onToggle}>
        {icon ? (
          <span className="mf-tint" style={{ '--k': tint } as CSSProperties}>
            <Icon name={icon} />
          </span>
        ) : null}
        <span className="mf-grow">
          {title}
          {sub ? <small className="mf-sub">{sub}</small> : null}
        </span>
        <Icon name="caretRight" />
      </GlassMenuItem>
      {open ? <div className="mf-fold-body">{children}</div> : null}
    </div>
  );
}
