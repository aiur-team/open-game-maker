import { GlassSegmented, GlassSelect } from '../../components/glass';
import { Icon } from '../../components/Icon';

const ACTIVITY_VIEWS = [
  { value: 'list', label: <Icon name="activityList" />, ariaLabel: 'List' },
  { value: 'kanban', label: <Icon name="activityBoard" />, ariaLabel: 'Board' },
  { value: 'gantt', label: <Icon name="activityTimeline" />, ariaLabel: 'Timeline' },
  { value: 'build', label: <Icon name="activityBuildOrder" />, ariaLabel: 'Build order' },
];

/** The scope picker and view switch (Activity.dc.html lines 190-193). */
export function ActivityToolbar({
  games,
  scope,
  cover,
  view,
  onChange,
}: {
  games: { id: string; title: string }[];
  scope: string;
  cover?: string | null;
  view: string;
  onChange(key: 'game' | 'view', value: string): void;
}) {
  return (
    <div className="activity-toolbar">
      {games.length > 0 && (
        <GlassSelect
          appearance="scope"
          image={cover}
          aria-label="Game"
          value={scope}
          onChange={(event) => onChange('game', event.target.value)}
        >
          <option value="all">All my games</option>
          {games.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </GlassSelect>
      )}
      <GlassSegmented
        appearance="icons"
        label="View"
        spatialFocus="initial"
        value={view}
        onValueChange={(value) => onChange('view', value)}
        options={ACTIVITY_VIEWS}
      />
    </div>
  );
}
