import { z } from 'zod';

import { IsoTime } from './api.js';
import { ChatMedia } from './chat.js';

/** The owner's readable view of a player report; diagnostics stay separate from the player's words. */
export const ReportApproval = z.object({
  reporter: z.object({ role: z.enum(['player', 'creator']), name: z.string().optional() }),
  created_at: IsoTime,
  text: z.string(),
  build_label: z.enum(['Latest build', 'Older build', 'Build unknown']),
  mode: z.enum(['play', 'edit']).optional(),
  device: z.string().optional(),
  screenshot: ChatMedia.extend({ kind: z.literal('image').optional() }).optional(),
  diagnostics: z.array(z.object({ key: z.string(), value: z.string() })),
});

export type ReportApproval = z.infer<typeof ReportApproval>;
