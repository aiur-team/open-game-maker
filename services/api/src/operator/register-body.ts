import { z } from 'zod';

import { RegisterGameBody } from '../admin/shapes.js';

export const OperatorRegisterBody = RegisterGameBody.extend({
  slug: z.string().min(1).max(48),
  createOnly: z.literal(true).optional(),
  /** The owners know which unreleased work everyone can read once the repository is public. */
  unreleasedNamed: z.literal(true).optional(),
}).strict();
