import { z } from 'zod';

export const MAX_EXECUTOR_THREAD_ATTACHMENTS = 6;

const noteText = /^[^[\]\r\n]+$/u;

export const ExecutorThreadElement = z
  .object({
    component: z.string().regex(noteText).max(80),
    label: z.string().regex(noteText).max(120).optional(),
    viewport: z.string().regex(/^\d{2,5}x\d{2,5}@\d(?:\.\d{1,2})?x$/u),
    build: z.string().regex(/^[\w.-]{1,64}$/u),
  })
  .strict();

export type ExecutorThreadElement = z.infer<typeof ExecutorThreadElement>;
