import type { ReactNode } from 'react';
import type { WorkWorkflow, WorkWorkflowStage, WorkStageStatus } from '@ogm/contracts';

import { GlassProgress, GlassStatus, GlassTaskSection } from '../../components/glass';
import './workflow-progress.css';

/* The board's own inline SVGs (WorkflowProgress.dc.html line 105): the tick, Build's house and the review eye. */
const svg = (size: number, stroke: number, body: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {body}
  </svg>
);
const TICK = svg(16, 2.4, <path d="M5 12.5l4.5 4.5L19 7.5" />);
const HOUSE = svg(17, 2, <path d="M4 20h16M6 20V10l6-5 6 5v10M10 20v-5h4v5" />);
const EYE = svg(
  15,
  2,
  <>
    <circle cx="12" cy="12" r="3" />
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
  </>,
);

export type WorkflowStage = WorkWorkflowStage;
export type WorkflowView = Omit<WorkWorkflow, 'ref'> & { request?: string | null };

const NAMES: Record<string, string> = { implementation: 'Build', verification: 'Check', ci: 'CI' };
const STATUS: Record<WorkStageStatus, string> = {
  pending: 'waiting to start',
  ready: 'ready to start',
  running: 'in progress',
  waiting: 'waiting',
  completed: 'complete',
  returned: 'returned',
  superseded: 'superseded',
  skipped: 'skipped',
};
const NODE: Record<WorkStageStatus, 'done' | 'current' | 'future'> = {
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

export function workflowPercent(stages: readonly WorkflowStage[]) {
  const counted = stages.filter((stage) => stage.status !== 'skipped');
  return counted.length
    ? Math.round((counted.filter((stage) => stage.status === 'completed').length * 100) / counted.length)
    : 0;
}

/** The lane of the task's own request. Work done beside it has lanes of its own. */
const requestLane = (stages: readonly WorkflowStage[]) => {
  const work = stages.filter(({ kind }) => kind === 'work');
  return work.some(({ lane }) => lane === 'request') ? 'request' : work[0]?.lane;
};

/** Kevin 2026-12-22: stages show only for a task that has a workflow. One stage is only the work itself. */
export const hasWorkflow = (stages: readonly WorkflowStage[] = []) => {
  const lane = requestLane(stages);
  return (
    stages.filter((stage) => stage.kind === 'work' && stage.lane === lane && stage.status !== 'skipped').length > 1
  );
};

function reviewFor(stage: WorkflowStage, stages: readonly WorkflowStage[]) {
  const gates = stages.filter(
    (other) => other.kind === 'gate' && other.lane === stage.lane && other.needs.includes(stage.id),
  );
  return gates.find((gate) => gate.status === 'waiting') ?? gates[0];
}

const finished = ({ id }: WorkflowStage) => `${name(id)} ${id === 'verification' || id === 'ci' ? 'passed' : 'done'}`;

/** The step a task is at, in the words of its card: "Build", "Build done" while its review waits, "Check passed". */
export function currentStep(stages: readonly WorkflowStage[] = [], phase?: string | null) {
  const lane = requestLane(stages);
  const work = stages.filter((stage) => stage.kind === 'work' && stage.lane === lane);
  const running = work.find(({ status }) => status === 'running');
  if (running) return name(running.id);
  const reviewed = work.find((stage) => reviewFor(stage, stages)?.status === 'waiting');
  if (reviewed) return finished(reviewed);
  const active = work.find(({ status }) => NODE[status] === 'current');
  if (active) return name(active.id);
  const last = work.filter(({ status }) => status === 'completed').at(-1);
  return last ? finished(last) : phase ? name(phase) : '';
}

/* WorkflowProgress.dc.html line 105: `.pane.stages` with the `.stage-rail` of stage pairs. */
function WorkflowStages({ stages }: { stages: readonly WorkflowStage[] }) {
  const lane = requestLane(stages);
  return (
    <section className="ogm-glass-pane pane stages" aria-label="Workflow stages">
      <h2 className="cap">Workflow stages</h2>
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
                    {stage.id === 'implementation' ? HOUSE : TICK}
                  </span>
                  <span className="stage-name">{name(stage.id)}</span>
                </div>
                {/* The board's orange eye: the review this stage waits on. No link until a review card is associated. */}
                {waiting && (
                  <span
                    className="review-gate waiting ogm-glass-orb ogm-tone-go ogm-accent-warn"
                    role="img"
                    aria-label={`${name(stage.id)} review waiting`}
                  >
                    {EYE}
                  </span>
                )}
              </div>
            );
          })}
      </div>
    </section>
  );
}

/* WorkflowProgress.dc.html line 106: the `.lanes` of `.lane.well` rows, for work done beside the task's own request. The
   board has "Working now" there while it runs, which Kevin took out: "yet a third progress bar" (2026-12-22). */
function FinishedLanes({ stages }: { stages: readonly WorkflowStage[] }) {
  const own = requestLane(stages);
  const beside = stages.filter(({ lane, status }) => lane !== own && status !== 'skipped');
  const lanes = [...new Set(beside.map(({ lane }) => lane))].filter((lane) =>
    beside.every((stage) => stage.lane !== lane || stage.status === 'completed'),
  );
  if (!lanes.length) return null;
  return (
    <GlassTaskSection label="Finished" count={lanes.length}>
      <div className="lanes">
        {lanes.map((lane) => (
          <div key={lane} className="lane well">
            <div className="lane-head">
              <b>{name(lane)}</b>
              <GlassStatus tone="work">Done</GlassStatus>
            </div>
            <GlassProgress value={100} label={`${name(lane)} progress`} />
          </div>
        ))}
      </div>
    </GlassTaskSection>
  );
}

/**
 * A task's own workflow (WorkflowProgress.dc.html): its stages, what is finished beside them, then the review that comes
 * next, until it is a request.
 */
export function WorkflowProgress({ stages }: { stages: readonly WorkflowStage[] }) {
  const gates = stages.filter(({ kind }) => kind === 'gate');
  const next = gates.some(({ status }) => status === 'waiting')
    ? undefined
    : gates.find(({ status }) => status === 'pending' || status === 'ready');
  const after = next && stages.find((stage) => stage.kind === 'work' && next.needs.includes(stage.id));
  return (
    <div className="workflow-state">
      <WorkflowStages stages={stages} />
      <FinishedLanes stages={stages} />
      {next && (
        <div className="ogm-glass-pane pane tint next-review ogm-accent-live">
          <span>
            <b>{next.round ? `Round ${next.round}` : `${name(after?.id ?? next.id)} review`}</b>
            <small>{after ? `After ${name(after.id)}` : 'Next review'}</small>
          </span>
        </div>
      )}
    </div>
  );
}
