import { bodyLimit } from 'hono/body-limit';

/** Room for a plan of the most steps, and an answer that says what to do when one is longer. */
export const createBodyLimit = bodyLimit({
  maxSize: 1_100_000,
  onError: (c) =>
    c.json({ error: 'invalid_request', message: 'The plan and its choices are too long. Shorten the texts.' }, 413),
});
