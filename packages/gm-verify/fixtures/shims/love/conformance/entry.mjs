// SPDX-License-Identifier: CC0-1.0
import { z } from 'zod';

z.config({ jitless: true });
await import('./game.mjs');
