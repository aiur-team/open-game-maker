import { Link } from 'react-router';
import type { ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { GlassStatus } from '../../components/glass';

export function EditorRequestEntry({
  badge,
  onClose,
  children,
}: {
  badge: number;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <>
      {children}
      {badge > 0 && (
        <Link
          className="ogm-glass-row ogm-glass-menu-item ogm-studio-menu-item"
          to="/all?menu=reviews"
          onClick={onClose}
        >
          <Icon name="request" />
          <span>All games requests</span>
          <GlassStatus tone="you">{badge}</GlassStatus>
        </Link>
      )}
    </>
  );
}

export function editorRequestEntry(visible: boolean, badge: number, onClose: () => void, children: ReactNode) {
  return visible ? (
    <EditorRequestEntry badge={badge} onClose={onClose}>
      {children}
    </EditorRequestEntry>
  ) : undefined;
}
