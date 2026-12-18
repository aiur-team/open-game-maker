import { useRef } from 'react';
import { Link } from 'react-router';
import { Icon } from '../../components/Icon';
import { useControllerNavigation } from '../../lib/input/controller-navigation';
import kit from '../glass-kit.module.css';
import { useAdminUnopenedMailCount } from './api';

export function AdminTools({ activeAgents }: { activeAgents?: number }) {
  const tools = useRef<HTMLElement>(null);
  useControllerNavigation(tools, true);
  const { data: unopened, isError } = useAdminUnopenedMailCount();
  const count = !isError && unopened ? (unopened === 50 ? '50+' : String(unopened)) : null;
  return (
    <nav ref={tools} className="admin-tool-links" aria-label="Admin tools">
      <Link
        className="ogm-glass-row ogm-glass-pane ogm-surface-card glass-users-agents"
        to="/all/activity"
        state={{ fromAdmin: true }}
      >
        <Icon name="activity" />
        <strong>All agents</strong>
        {activeAgents !== undefined && <span className="glass-users-count">{activeAgents}</span>}
      </Link>
      <Link className="ogm-glass-row" to="/admin/mail" aria-label={count ? `Mail, ${count} unopened` : undefined}>
        <Icon name="mail" />
        <span>Mail</span>
        {count && <span className={kit.cnt}>{count}</span>}
      </Link>
      <Link className="ogm-glass-row" to="/admin/resources">
        <Icon name="energy" />
        <span>Resources</span>
      </Link>
      <Link className="ogm-glass-row" to="/admin/import">
        <Icon name="download" />
        <span>Import a game</span>
      </Link>
    </nav>
  );
}
