import { z } from 'zod';

z.config({ jitless: true });
await import('./game.mjs');
