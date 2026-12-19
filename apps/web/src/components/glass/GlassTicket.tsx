import type { InputHTMLAttributes, ReactNode } from 'react';
import './glass-board.css';
import './glass-tasks.css';
import './glass-task-list.css';
import './glass-ticket.css';

/* The ticket chat's decisions and its desktop window, copied from docs/design/ux-canvas/project/TicketChatHistory.dc.html
   (markup lines 65-74) and TicketChatHistoryDesktop.dc.html (markup lines 48-67). */

const stroke = (size: number, width: number, body: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    strokeWidth={width}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {body}
  </svg>
);
const TICK = <path d="M5 12.5l4.5 4.5L19 7.5" />;

export type GlassDecisionOption = { id: string; label: string; image?: string };

/** The open decision: the round, the question, lettered choices and a note. */
export function GlassDecision({
  round,
  question,
  options,
  selected,
  note,
  onChoose,
  onDictate,
}: {
  round: string;
  question: string;
  options: readonly GlassDecisionOption[];
  selected?: string;
  note: InputHTMLAttributes<HTMLInputElement>;
  onChoose(id: string): void;
  onDictate(): void;
}) {
  return (
    <article className="rv pane strong" aria-label={question}>
      <div className="rv-hd">
        <span className="pill you">{round}</span>
        <b>{question}</b>
      </div>
      <div className="rv-ab">
        {options.map((option, index) => {
          const letter = String.fromCharCode(65 + index);
          return (
            <button
              key={option.id}
              className="choice"
              type="button"
              aria-label={`Choose ${letter}: ${option.label}`}
              aria-pressed={option.id === selected}
              onClick={() => onChoose(option.id)}
            >
              {option.image ? <img src={option.image} alt="" /> : <span className="choice-label">{option.label}</span>}
              <span className="k">{letter}</span>
            </button>
          );
        })}
      </div>
      <div className="rv-ft">
        <input type="text" aria-label="Review note" placeholder="Add a note" {...note} />
        <button className="orb sm" type="button" aria-label="Dictate" onClick={onDictate}>
          {stroke(
            18,
            2,
            <>
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
            </>,
          )}
        </button>
      </div>
    </article>
  );
}

export type GlassTicketTone = 'work' | 'you' | 'done' | 'fail' | 'wait';

/** The desktop ticket window's header: still, number and title, state, and the issue, pull request, copy and close. */
export function GlassTicketWindowHeader({
  titleId,
  ticket,
  title,
  image,
  status,
  percent,
  facts,
  issueUrl,
  pull,
  copied,
  onCopy,
  onClose,
}: {
  titleId?: string;
  ticket: string;
  title: string;
  image?: string;
  status?: { tone: GlassTicketTone; label: string };
  percent?: number;
  facts: readonly string[];
  issueUrl?: string;
  pull?: { number: number; url: string };
  copied: boolean;
  onCopy(): void;
  onClose(): void;
}) {
  return (
    <header className="tkm-h">
      {image && <img className="th" src={image} alt="" />}
      <div className="tt">
        <h2 id={titleId} className="h2">
          <span>#{ticket}</span>
          {title}
        </h2>
        <div className="meta">
          {status && <span className={`pill ${status.tone}`}>{status.label}</span>}
          {percent !== undefined && <span className="num">{percent}%</span>}
          {facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </div>
      </div>
      <div className="tkm-act">
        {issueUrl && (
          <a className="orb" href={issueUrl} aria-label="Issue on GitHub">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
              <path d="M12 2.5a9.5 9.5 0 0 0-3 18.5c.5.1.7-.2.7-.5v-1.7c-2.6.6-3.2-1.2-3.2-1.2-.4-1.1-1-1.4-1-1.4-.9-.6 0-.6 0-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1 2.9.8.1-.6.3-1 .6-1.3-2.1-.2-4.3-1-4.3-4.7 0-1 .4-1.9 1-2.6-.1-.2-.4-1.2.1-2.5 0 0 .8-.3 2.6 1a9 9 0 0 1 4.8 0c1.8-1.3 2.6-1 2.6-1 .5 1.3.2 2.3.1 2.5.6.7 1 1.6 1 2.6 0 3.7-2.2 4.5-4.3 4.7.3.3.6.9.6 1.8v2.7c0 .3.2.6.7.5A9.5 9.5 0 0 0 12 2.5z" />
            </svg>
          </a>
        )}
        {pull && (
          <a className="prl" href={pull.url} aria-label={`Pull request ${pull.number}`}>
            {stroke(
              18,
              2,
              <>
                <circle cx="6" cy="6" r="2.5" />
                <circle cx="6" cy="18" r="2.5" />
                <circle cx="18" cy="18" r="2.5" />
                <path d="M6 8.5v7M18 15.5V10a3 3 0 0 0-3-3h-4M13 4.5 10.5 7 13 9.5" />
              </>,
            )}
            #{pull.number}
          </a>
        )}
        <button className="orb" type="button" aria-label={copied ? 'Link copied' : 'Copy link'} onClick={onCopy}>
          {copied
            ? stroke(20, 2.2, TICK)
            : stroke(
                20,
                2,
                <>
                  <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
                  <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
                </>,
              )}
        </button>
        <button className="orb" type="button" aria-label="Close" onClick={onClose}>
          {stroke(20, 2.2, <path d="M6 6l12 12M18 6 6 18" />)}
        </button>
      </div>
    </header>
  );
}

export type GlassTicketPhase = { id: string; name: string; state: 'done' | 'cur' | 'todo'; note?: string };
export type GlassTicketLink = {
  id: string;
  title: string;
  href?: string;
  placeholder: string;
  status: { tone: GlassTicketTone; label: string };
};

/** The desktop ticket window's side column: progress, work phases and the tickets around this one. */
export function GlassTicketWindowSide({
  percent,
  phases,
  links,
}: {
  percent?: number;
  phases: readonly GlassTicketPhase[];
  links: readonly { name: string; tickets: readonly GlassTicketLink[] }[];
}) {
  return (
    <aside className="tkm-side">
      {percent !== undefined && (
        <div
          className="bar"
          role="progressbar"
          aria-label="Ticket progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <b style={{ width: `${percent}%` }} />
        </div>
      )}
      {phases.length > 0 && (
        <ol className="wph" aria-label="Work phases">
          {phases.map((phase) => (
            <li key={phase.id} className={phase.state} aria-current={phase.state === 'cur' ? 'step' : undefined}>
              <span className="ic">{phase.state === 'done' && stroke(14, 3, TICK)}</span>
              <span className="n">{phase.name}</span>
              <small>{phase.note}</small>
            </li>
          ))}
        </ol>
      )}
      {links.map(
        ({ name, tickets }) =>
          tickets.length > 0 && (
            <div key={name} className="sec">
              <div className="cap">{name}</div>
              {tickets.map((ticket) => (
                <a key={ticket.id} className="row minirow wk pic" href={ticket.href}>
                  <span className={ticket.placeholder} aria-hidden="true" />
                  <span className="t grow wk-t">{ticket.title}</span>
                  <span className={`pill ${ticket.status.tone}`}>{ticket.status.label}</span>
                </a>
              ))}
            </div>
          ),
      )}
    </aside>
  );
}
