import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { Icon } from '../../components/Icon';
import { useAdminUnopenedMailCount } from '../admin/api';
import { OriginalsSetting } from '../admin/OriginalsSetting';
import kit from '../glass-kit.module.css';

/** The admin's tools that belong to no game and to no person, each on its own page (the Tools board). */
export function ToolsTab() {
  const { data: unopened, isError } = useAdminUnopenedMailCount();
  const mail = !isError && unopened ? (unopened === 50 ? '50+' : String(unopened)) : null;
  return (
    <div className="settings-columns">
      <div>
        <Group title="Games">
          <Tool page="import" icon="download" label="Import a game" />
          <Tool page="builds" icon="activity" label="Build history" />
          <Tool page="invites" icon="person" label="Game invites" />
        </Group>
        <Group title="Assets">
          <Tool page="intake" icon="assets" label="Asset intake" />
          <OriginalsSetting />
        </Group>
      </div>
      <div>
        <Group title="App">
          <Tool page="mail" icon="mail" label="Mail" count={mail} />
          <Tool page="ui" icon="layers" label="UI library" />
        </Group>
      </div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section" aria-label={title}>
      <h2 className="settings-cap">{title}</h2>
      <div className="settings-group">{children}</div>
    </section>
  );
}

function Tool({ page, icon, label, count }: { page: string; icon: string; label: string; count?: string | null }) {
  return (
    <Link
      className="ogm-glass-row settings-row"
      to={`/settings/tools/${page}`}
      aria-label={count ? `${label}, ${count} unopened` : undefined}
    >
      <span className="settings-icon" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <span className="settings-grow">{label}</span>
      {count && <span className={kit.cnt}>{count}</span>}
      <Icon name="forward" />
    </Link>
  );
}
