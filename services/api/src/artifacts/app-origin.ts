import type { AppDeps } from '../app/types.js';

/** The same origins trusted by app authentication may initiate an app-origin asset request. */
export function allowedAppOrigin(deps: AppDeps, origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    return origin === new URL(deps.config.appOrigin).origin || (deps.config.previewOrigins ?? []).includes(origin);
  } catch {
    return false;
  }
}
