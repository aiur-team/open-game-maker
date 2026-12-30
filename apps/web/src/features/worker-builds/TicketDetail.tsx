// One ticket of a game, running or closed, as the API's ticket detail describes it (#873, aiur-team/aiur#8043).
export type TicketDetailView = {
  ticket: string;
  /** Aiur's snapshot of the ticket. Not every source has one. */
  version?: string;
  /** Which opening of the ticket this is; a reopened ticket has another. The API doesn't send it yet (#4798). */
  generation?: string;
  title: string;
  status: string;
  phase: string | null;
  running: boolean;
  activity: string | null;
  summary: string | null;
  issueUrl: string | null;
  pr: { number: number; url: string; state: string; ci: string | null } | null;
  media: {
    id: string;
    kind: 'image' | 'video' | 'audio';
    blobId: string;
    caption: string | null;
    capturedAt?: string | null;
  }[];
  mediaPending: number;
  timeline: { at: string; kind: string; label: string | null; quote: string | null }[];
};
