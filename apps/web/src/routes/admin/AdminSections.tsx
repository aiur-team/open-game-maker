import { Link, matchPath, useNavigate } from 'react-router';

import { Icon } from '../../components/Icon';
import { GlassSegmented } from '../../components/glass';

const SECTIONS = [
  { value: 'budgets', label: 'Resources' },
  { value: 'builds', label: 'Work' },
  { value: 'intake', label: 'Intake' },
];

/** The section a page belongs to: its own tab, or the one it is opened from. */
export function adminSection(pathname: string): string {
  if (matchPath('/admin/budgets', pathname) || matchPath('/admin/energy', pathname)) return 'budgets';
  if (matchPath('/admin/intake', pathname)) return 'intake';
  return matchPath('/admin/builds/*', pathname) || matchPath('/admin/invites', pathname) ? 'builds' : 'directory';
}

/** The four tabs under an Admin page's title (Admin.dc.html, Users.dc.html, AdminCosts.dc.html). */
export function AdminSections({
  section,
  people = true,
  rim,
}: {
  section: string;
  people?: boolean;
  /** The section boards draw the glass rim round the tabs; People and Users don't. */
  rim?: 'glass';
}) {
  const navigate = useNavigate();
  return (
    <nav className="admin-sections" aria-label="Admin sections">
      <GlassSegmented
        label="Admin sections"
        value={section}
        rim={rim}
        tone={people ? undefined : 'info'}
        variant={people ? undefined : 'flat'}
        options={[{ value: 'directory', label: people ? 'People' : 'Users' }, ...SECTIONS]}
        onValueChange={(value) => {
          if (value !== 'directory') navigate(`/admin/${value}`);
          else if (section !== 'directory') navigate('/admin');
        }}
      />
    </nav>
  );
}

const MORE = [
  { to: '/admin/invites', icon: 'mail', label: 'Invites' },
  { to: '/admin/resources', icon: 'energy', label: 'Resources' },
  { to: '/admin/energy', icon: 'settings', label: 'Minerals and Gas' },
  { to: '/admin/ui', icon: 'layers', label: 'UI library' },
];

/** The pages with no tab and no row on a board, on Work because Work has no board of its own. */
export function AdminMoreLinks() {
  return (
    <nav className="admin-tool-links" aria-label="More admin pages">
      {MORE.map(({ to, icon, label }) => (
        <Link key={to} className="ogm-glass-row" to={to}>
          <Icon name={icon} />
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}
