import { useEffect, useState } from 'react';
import { GlassTaskLinks } from '../../components/glass';
import { useShortTaskLink } from '../share/short-link';
import type { TicketDetailView } from './TicketDetail';

const web = (url: string | null | undefined) => (url && /^https?:\/\//iu.test(url) ? url : undefined);

/** The task's issue, its pull request and a link to copy. */
export function TaskLinks({ gameId, ticket, detail }: { gameId: string; ticket: string; detail?: TicketDetailView }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const link = useShortTaskLink(gameId, ticket);
  const pullUrl = web(detail?.pr?.url);
  return (
    <GlassTaskLinks
      issueUrl={web(detail?.issueUrl)}
      pull={detail?.pr && pullUrl ? { number: detail.pr.number, url: pullUrl, state: detail.pr.state } : undefined}
      copied={copied}
      onCopy={() =>
        void navigator.clipboard
          .writeText(link)
          .then(() => setCopied(true))
          .catch(() => {})
      }
    />
  );
}
