import { Hono } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { changelogBackfillRoutes } from './changelog-routes.js';
import { outsideChangeRoutes } from './outside-changes.js';
import { operatorReviewCloseRoutes } from './review-close.js';

/** The operator's routes that live in files of their own. */
export const operatorPartRoutes = new Hono<ApiBindings>()
  .route('/', changelogBackfillRoutes)
  .route('/', operatorReviewCloseRoutes)
  .route('/', outsideChangeRoutes);
