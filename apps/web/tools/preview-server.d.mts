import type { Server } from 'node:http';

export function createPreviewServer(options: { dir: string; api: string; origin: string }): Server;
