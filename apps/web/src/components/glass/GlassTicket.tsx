import type { CSSProperties, ReactNode } from 'react';
import { apiMediaProps, apiResourceUrl } from '../../lib/api/origin';
import './glass-board.css';
import './glass-tasks.css';
import './glass-task-list.css';
import './glass-ticket.css';

/* The task chat's decisions and its desktop window, copied from docs/design/ux-canvas/project/TicketChatHistory.dc.html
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

export type GlassTicketTone = 'work' | 'you' | 'done' | 'fail' | 'wait';

/** A task's own links: its GitHub issue, its pull request and a link to copy. */
export function GlassTaskLinks({
  issueUrl,
  pull,
  copied,
  onCopy,
}: {
  issueUrl?: string;
  pull?: { number: number; url: string; state?: string };
  copied: boolean;
  onCopy(): void;
}) {
  return (
    <>
      {issueUrl && (
        <a className="orb" href={issueUrl} aria-label="Issue on GitHub">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
            <path d="M12 2.5a9.5 9.5 0 0 0-3 18.5c.5.1.7-.2.7-.5v-1.7c-2.6.6-3.2-1.2-3.2-1.2-.4-1.1-1-1.4-1-1.4-.9-.6 0-.6 0-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1 2.9.8.1-.6.3-1 .6-1.3-2.1-.2-4.3-1-4.3-4.7 0-1 .4-1.9 1-2.6-.1-.2-.4-1.2.1-2.5 0 0 .8-.3 2.6 1a9 9 0 0 1 4.8 0c1.8-1.3 2.6-1 2.6-1 .5 1.3.2 2.3.1 2.5.6.7 1 1.6 1 2.6 0 3.7-2.2 4.5-4.3 4.7.3.3.6.9.6 1.8v2.7c0 .3.2.6.7.5A9.5 9.5 0 0 0 12 2.5z" />
          </svg>
        </a>
      )}
      {pull && (
        <a
          className="prl"
          href={pull.url}
          aria-label={[`Pull request ${pull.number}`, pull.state].filter(Boolean).join(', ')}
        >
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
      <button className="orb" type="button" aria-label="Copy link" onClick={onCopy}>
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
      <span className="sr" role="status">
        {copied && 'Link copied'}
      </span>
    </>
  );
}

export type HeaderPicture = {
  image?: string;
  /** The words the picture lacks: a game's logo, where its cover has none painted in. */
  logo?: string;
};

/** The picture a conversation's header stands on, for a header with `.ticket-image-nav`. */
export function headerPicture({ image, logo }: HeaderPicture) {
  const url = (address?: string) => address && `url(${JSON.stringify(apiResourceUrl(address))})`;
  return {
    'data-image': image || logo ? '' : undefined,
    style: { '--ticket-image': url(image), '--ticket-logo': url(logo) } as CSSProperties,
  };
}

/** The desktop task window's header: its picture and title, then the menu and close. */
export function GlassTicketWindowHeader({
  titleId,
  title,
  image,
  logo,
  menu,
  onClose,
}: HeaderPicture & {
  titleId?: string;
  title: string;
  menu?: ReactNode;
  onClose(): void;
}) {
  return (
    <header className="tkm-h ticket-image-nav" {...headerPicture({ image })}>
      {(image || logo) && (
        <span className="th">
          {image && <img {...apiMediaProps(image)} alt="" />}
          {logo && <img className="th-logo" {...apiMediaProps(logo)} alt="" />}
        </span>
      )}
      <div className="tt">
        <h2 id={titleId} className="h2">
          {title}
        </h2>
      </div>
      <div className="tkm-act">
        {menu}
        <button className="orb" type="button" aria-label="Close" onClick={onClose}>
          {stroke(20, 2.2, <path d="M6 6l12 12M18 6 6 18" />)}
        </button>
      </div>
    </header>
  );
}
