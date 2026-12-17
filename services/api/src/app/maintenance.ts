import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { ApiError } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';
import type { MiddlewareHandler } from 'hono';

import type { ApiBindings } from './types.js';

const readMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

// `ogm-db maintenance on` creates a `maintenance` file beside the database (#3319). While it exists, write requests
// answer 503 so a cutover snapshot misses nothing, and reads are still served. The file is checked per write, so the
// flag takes effect without a restart. An in-memory database has no data directory and never enters maintenance, nor
// does an app built without one (unit tests that build partial deps).
export function maintenanceGate(sqlite: Sqlite | undefined): MiddlewareHandler<ApiBindings> {
  const flag = sqlite && !sqlite.memory ? join(dirname(sqlite.name), 'maintenance') : null;
  return async (c, next) => {
    if (flag && !readMethods.has(c.req.method) && existsSync(flag)) {
      c.header('retry-after', '60');
      return c.json({ error: 'maintenance' } satisfies ApiError, 503);
    }
    await next();
  };
}
