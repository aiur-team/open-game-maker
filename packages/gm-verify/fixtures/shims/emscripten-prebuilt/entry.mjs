import { z } from 'zod';

// The bootstrap shares this Zod instance with the SDK. Configure it before loading the game.
z.config({ jitless: true });
await import('./game.mjs');
