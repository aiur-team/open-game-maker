import { GlassPane, GlassProgress, GlassStatus } from '../../components/glass';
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
  implementation: 'build',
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
    <GlassPane className="workflow-card workflow-stages">
      <h3>Workflow stages</h3>
      <ol className="workflow-stage-rail" aria-label="Workflow stages">
        {stages
          .filter((stage) => stage.kind === 'work' && stage.lane === lane)
          .map((stage) => {
            const review = reviewFor(stage, stages);
            const waiting = review?.status === 'waiting';
            const active = stage.status === 'running' || stage.status === 'ready' || waiting;
            return (
              <li key={stage.id} className="workflow-stage-pair" aria-current={active ? 'step' : undefined}>
                <div className="workflow-stage">
                  <span
                    className={`workflow-stage-node is-${stage.status}`}
                    role="img"
                    aria-label={`${name(stage.id)}: ${STATUS[stage.status]}`}
                  >
                    <Icon
                      name={
                        stage.status === 'completed' && stage.id !== 'implementation'
                          ? 'check'
                          : (ICONS[stage.id] ?? 'activity')
                      }
                    />
                  </span>
                  <span>{name(stage.id)}</span>
                </div>
                {/* The board's orange eye: the review this stage waits on. No link until a review card is associated. */}
                {waiting && (
                  <span
                    className="workflow-review-gate ogm-accent-warn"
                    role="img"
                    aria-label={`${name(stage.id)} review waiting`}
                  >
                    <Icon name="eye" />
                  </span>
                )}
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
  const done = (lane: string) =>
    stages.every((stage) => stage.lane !== lane || stage.status === 'completed' || stage.status === 'skipped');
  return (
    <section aria-label="Parallel lanes" className="workflow-lanes">
      <h3>
        {finished || lanes.every(done) ? 'Finished' : 'Working now'} <span>{lanes.length}</span>
      </h3>
      {lanes.map((lane) => {
        const items = stages.filter((stage) => stage.lane === lane && stage.status !== 'skipped');
        const working = items.some((stage) => stage.status === 'running');
        const complete = items.length > 0 && items.every((stage) => stage.status === 'completed');
        const percent = items.length
          ? Math.round((items.filter((stage) => stage.status === 'completed').length * 100) / items.length)
          : 0;
        const blocker = stages.find(
          (stage) =>
            stage.lane !== lane &&
            stage.status !== 'completed' &&
            items.some((item) => item.status !== 'completed' && item.needs.includes(stage.id)),
        );
        return (
          <GlassPane key={lane} className="workflow-card workflow-lane">
            <div>
              <b>{name(lane)}</b>
              <GlassStatus tone={working || complete ? 'work' : 'wait'}>
                {working ? 'Working' : complete ? 'Done' : blocker ? `Waits on ${name(blocker.lane)}` : 'Waiting'}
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

export function WorkflowProgress({ workflow, request }: { workflow: WorkflowView; request?: string }) {
  const stages = workflow.stages;
  const primary =
    stages.find((stage) => stage.kind === 'work' && stage.lane === 'request')?.lane ??
    stages.find((stage) => stage.kind === 'work')?.lane ??
    '';
  const counted = stages.filter((stage) => stage.status !== 'skipped');
  const percent = workflowPercent(stages);
  const finished = counted.length > 0 && counted.every((stage) => stage.status === 'completed');
  const waiting = stages.find((stage) => stage.kind === 'gate' && stage.status === 'waiting');
  const next =
    waiting ??
    stages.find((stage) => stage.kind === 'gate' && (stage.status === 'pending' || stage.status === 'ready'));
  const after = next && stages.find((stage) => stage.kind === 'work' && next.needs.includes(stage.id));
  const estimate = finished ? 'Workflow complete' : waiting ? 'Ready for your review' : undefined;
  return (
    <div className="workflow-progress">
      <GlassPane className="workflow-card workflow-request" aria-label="Request progress">
        <div className="workflow-ask">{request || workflow.request || workflow.title}</div>
        {counted.length > 0 && (
          <div className="workflow-overall">
            <GlassProgress value={percent} label="Workflow steps complete" />
            <b>{percent}%</b>
          </div>
        )}
        {estimate && <div className="workflow-estimate">{estimate}</div>}
      </GlassPane>
      <WorkflowStages stages={stages} lane={primary} />
      <WorkflowLanes stages={stages} primary={primary} finished={finished} />
      {!finished && next && (
        <GlassPane className="workflow-next" tint={waiting ? 'warn' : 'live'}>
          <b>{next.round ? `Round ${next.round}` : `${name(after?.id ?? next.id)} review`}</b>
          <small>{waiting ? 'Ready for your review' : after ? `After ${name(after.id)}` : 'Next review'}</small>
        </GlassPane>
      )}
    </div>
  );
}
