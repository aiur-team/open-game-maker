import { GlassTaskScope } from '../../components/glass';
import type { TaskScope } from './taskScopes';

type ListKind = 'tasks' | 'requests';
export function RequestListHeading({
  scope,
  gameName,
  count,
  listKind,
  onChange,
}: {
  scope: TaskScope;
  gameName: string;
  count: number;
  listKind: ListKind;
  onChange(kind: ListKind): void;
}) {
  if (scope !== 'all')
    return (
      <div className="sp task-head">
        <h1 className="h2">{gameName}</h1>
      </div>
    );
  return (
    <div className="request-list-switch">
      <GlassTaskScope<ListKind>
        label="List"
        value={listKind}
        options={[
          { value: 'tasks', label: 'Tasks' },
          { value: 'requests', label: <>Requests {count > 0 && <span className="cnt">{count}</span>}</> },
        ]}
        onValueChange={onChange}
      />
    </div>
  );
}
