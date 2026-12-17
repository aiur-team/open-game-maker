import { GlassButton, GlassPane, GlassProgress, GlassStatus } from '../../components/glass';
import { Icon } from '../../components/Icon';
import './workflow-progress.css';

type StageStatus = 'pending' | 'ready' | 'running' | 'waiting' | 'completed' | 'returned' | 'superseded' | 'skipped';
export type WorkflowStage = {
  id: string;
  lane: string;
  needs: string[];
  kind: 'work' | 'gate';
  status: StageStatus;
  round: number | null;
};
export type WorkflowView = {
  title: string;
  interpretation: string | null;
  request?: string | null;
  stages: WorkflowStage[];
};

const NAMES: Record<string, string> = { implementation: 'Build', verification: 'Check' };
const ICONS: Record<string, string> = {
  mock: 'picture',
  prototype: 'play',
  implementation: 'edit',
  verification: 'check',
};
const STATUS: Record<StageStatus, string> = {
  pending: 'waiting to start',
  ready: 'ready to start',
  running: 'in progress',
  waiting: 'waiting',
  completed: 'complete',
  returned: 'returned',
  superseded: 'superseded',
  skipped: 'skipped',
};
const name = (value: string) => NAMES[value] ?? value.replaceAll(/[_-]+/g, ' ').replace(/^./, (s) => s.toUpperCase());

export function workflowPercent(stages: WorkflowStage[]) {
  const counted = stages.filter((stage) => stage.status !== 'skipped');
  return counted.length
    ? Math.round((counted.filter((stage) => stage.status === 'completed').length * 100) / counted.length)
    : 0;
}

function reviewFor(stage: WorkflowStage, stages: WorkflowStage[]) {
  const gates = stages.filter(
    (other) => other.kind === 'gate' && other.lane === stage.lane && other.needs.includes(stage.id),
  );
  return gates.find((gate) => gate.status === 'waiting') ?? gates[0];
}

function WorkflowStages({ stages, lane }: { stages: WorkflowStage[]; lane: string }) {
  return (
    <GlassPane surface="card" className="workflow-stages">
      <h3>Workflow stages</h3>
      <ol className="workflow-stage-rail" aria-label="Workflow stages">
        {stages
          .filter((stage) => stage.kind === 'work' && stage.lane === lane)
          .map((stage) => {
            const review = reviewFor(stage, stages);
            const active = stage.status === 'running' || stage.status === 'ready' || review?.status === 'waiting';
            return (
              <li key={stage.id} className="workflow-stage-pair" aria-current={active ? 'step' : undefined}>
                <div className="workflow-stage">
                  <span
                    className={`workflow-stage-node is-${stage.status}`}
                    role="img"
                    aria-label={`${name(stage.id)}: ${STATUS[stage.status]}`}
                  >
                    <Icon name={stage.status === 'completed' ? 'check' : (ICONS[stage.id] ?? 'activity')} />
                  </span>
                  <span>{name(stage.id)}</span>
                </div>
              </li>
            );
          })}
      </ol>
    </GlassPane>
  );
}

function WorkflowLanes({ stages, primary, finished }: { stages: WorkflowStage[]; primary: string; finished: boolean }) {
  const lanes = [...new Set(stages.filter((stage) => stage.status !== 'skipped').map((stage) => stage.lane))].filter(
    (lane) => lane !== primary,
  );
  if (!lanes.length) return null;
  return (
    <section aria-label="Parallel lanes" className="workflow-lanes">
      <h3>
        {finished ? 'Finished' : 'Working now'} <span>{lanes.length}</span>
      </h3>
      {lanes.map((lane) => {
        const items = stages.filter((stage) => stage.lane === lane && stage.status !== 'skipped');
        const working = items.some((stage) => stage.status === 'running');
        const complete = items.length > 0 && items.every((stage) => stage.status === 'completed');
        const percent = items.length
          ? Math.round((items.filter((stage) => stage.status === 'completed').length * 100) / items.length)
          : 0;
        return (
          <GlassPane key={lane} surface="well" className="workflow-lane">
            <div>
              <b>{name(lane)}</b>
              <GlassStatus tone={working || complete ? 'work' : 'wait'} size="sm">
                {working ? 'Working' : complete ? 'Done' : 'Waiting'}
              </GlassStatus>
            </div>
            <GlassProgress
              value={percent}
              tone={working || complete ? 'work' : 'waiting'}
              label={`${name(lane)} steps complete`}
            />
          </GlassPane>
        );
      })}
    </section>
  );
}

export function WorkflowProgress({
  workflow,
  request,
  onReviews,
}: {
  workflow: WorkflowView;
  request?: string;
  onReviews(): void;
}) {
  const stages = workflow.stages;
  const primary =
    stages.find((stage) => stage.kind === 'work' && stage.lane === 'request')?.lane ??
    stages.find((stage) => stage.kind === 'work')?.lane ??
    '';
  const counted = stages.filter((stage) => stage.status !== 'skipped');
  const percent = workflowPercent(stages);
  const finished = counted.length > 0 && counted.every((stage) => stage.status === 'completed');
  const next = stages.find((stage) => stage.kind === 'gate' && stage.status === 'waiting');
  return (
    <div className="workflow-progress">
      <GlassPane surface="card" className="workflow-request" aria-label="Request progress">
        <div className="workflow-ask">{request || workflow.request || workflow.title}</div>
        {counted.length > 0 && (
          <div className="workflow-overall">
            <GlassProgress value={percent} label="Workflow steps complete" />
            <b>{percent}%</b>
          </div>
        )}
        <div className="workflow-estimate">{finished ? 'Workflow complete' : 'Time estimate unavailable'}</div>
      </GlassPane>
      <WorkflowStages stages={stages} lane={primary} />
      <WorkflowLanes stages={stages} primary={primary} finished={finished} />
      {!finished && (
        <GlassPane surface="card" className="workflow-next">
          <span>{next ? 'Waiting for review · Link unavailable' : 'Next review not yet available'}</span>
        </GlassPane>
      )}
      <GlassButton size="sm" onClick={onReviews}>
        Reviews
      </GlassButton>
    </div>
  );
}
