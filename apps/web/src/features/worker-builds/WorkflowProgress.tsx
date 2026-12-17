import type { CSSProperties } from 'react';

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
const NODE: Record<StageStatus, 'done' | 'current' | 'future'> = {
  completed: 'done',
  running: 'current',
  ready: 'current',
  waiting: 'current',
  returned: 'current',
  pending: 'future',
  superseded: 'future',
  skipped: 'future',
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

/* The board's `.bar` with its `<b>` fill (glass.css lines 93-95). */
function Bar({ value, label, thin }: { value: number; label: string; thin?: boolean }) {
  return (
    <div
      className={thin ? 'bar thin' : 'bar'}
      role="progressbar"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <b style={{ width: `${value}%` }} />
    </div>
  );
}

/* WorkflowProgress.dc.html line 105: `.pane.stages` with the `.stage-rail` of stage pairs. */
function WorkflowStages({ stages, lane }: { stages: WorkflowStage[]; lane: string }) {
  return (
    <section className="pane stages" aria-label="Workflow stages and reviews">
      <div className="section-title">Workflow stages</div>
      <div className="stage-rail" role="list" aria-label="Workflow stages">
        {stages
          .filter((stage) => stage.kind === 'work' && stage.lane === lane)
          .map((stage) => {
            const review = reviewFor(stage, stages);
            const waiting = review?.status === 'waiting';
            const active = stage.status === 'running' || stage.status === 'ready' || waiting;
            return (
              <div key={stage.id} className="stage-pair" role="listitem" aria-current={active ? 'step' : undefined}>
                <div className="stage-unit">
                  <span
                    className={`stage-node ${NODE[stage.status]}`}
                    role="img"
                    aria-label={`${name(stage.id)}: ${STATUS[stage.status]}`}
                  >
                    {/* The board draws Build's house in every state and a tick on every other stage. */}
                    <Icon name={stage.id === 'implementation' ? 'build' : 'stageCheck'} />
                  </span>
                  <span className="stage-name">{name(stage.id)}</span>
                </div>
                {/* The board's orange eye: the review this stage waits on. No link until a review card is associated. */}
                {waiting && (
                  <span className="review-gate waiting" role="img" aria-label={`${name(stage.id)} review waiting`}>
                    <Icon name="reviewEye" />
                  </span>
                )}
              </div>
            );
          })}
      </div>
    </section>
  );
}

/* WorkflowProgress.dc.html line 106: the `.lanes` of `.lane.well` rows. */
function WorkflowLanes({ stages, primary, finished }: { stages: WorkflowStage[]; primary: string; finished: boolean }) {
  const lanes = [...new Set(stages.filter((stage) => stage.status !== 'skipped').map((stage) => stage.lane))].filter(
    (lane) => lane !== primary,
  );
  if (!lanes.length) return null;
  const done = (lane: string) =>
    stages.every((stage) => stage.lane !== lane || stage.status === 'completed' || stage.status === 'skipped');
  return (
    <section aria-label="Parallel lanes">
      <h3 className="section-title">
        {finished || lanes.every(done) ? 'Finished' : 'Working now'} <span className="count">{lanes.length}</span>
      </h3>
      <div className="lanes">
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
            <div key={lane} className="lane well">
              <div className="lane-head">
                <b>{name(lane)}</b>
                <span className={working || complete ? 'pill work' : 'pill wait'}>
                  {working ? 'Working' : complete ? 'Done' : blocker ? `Waits on ${name(blocker.lane)}` : 'Waiting'}
                </span>
              </div>
              {working || complete ? (
                <Bar thin value={percent} label={`${name(lane)} steps complete`} />
              ) : (
                <div
                  className="bar thin dash"
                  role="progressbar"
                  aria-label={`${name(lane)} steps complete`}
                  aria-valuenow={percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The approved #3149 Ticket tab (WorkflowProgress.dc.html lines 103-107), markup and classes copied. */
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
    <div className={`workflow-state ${finished ? 'state-complete' : waiting ? 'state-review' : 'state-progress'}`}>
      <section className="pane request" aria-label="Request progress">
        <div className="ask">{request || workflow.request || workflow.title}</div>
        {counted.length > 0 && (
          <div className="progress-row">
            <Bar value={percent} label="Workflow steps complete" />
            <b className="percent">{percent}%</b>
          </div>
        )}
        {/* ponytail: no time estimate exists in the workflow or build-queue data, so "About 2 h" has no source;
            the empty line keeps the board's spacing. Fill it when aiur reports one. */}
        <div className="estimate">{estimate}</div>
      </section>
      <WorkflowStages stages={stages} lane={primary} />
      <WorkflowLanes stages={stages} primary={primary} finished={finished} />
      {!finished && next && (
        <div
          className="pane tint next-review"
          style={
            (waiting
              ? { '--k': 'var(--orange)', '--edge': 'var(--ticket-board-tint-edge-orange)' }
              : { '--k': 'var(--purple)' }) as Record<string, string> as CSSProperties
          }
        >
          <span>
            <b>{next.round ? `Round ${next.round}` : `${name(after?.id ?? next.id)} review`}</b>
            <small>{waiting ? 'Ready for your review' : after ? `After ${name(after.id)}` : 'Next review'}</small>
          </span>
        </div>
      )}
    </div>
  );
}
