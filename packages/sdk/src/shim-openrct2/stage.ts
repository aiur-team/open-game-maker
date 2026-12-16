import { fileURLToPath } from 'node:url';

/** Experimental source-build recipe and patch shipped with the SDK. */
export const openRCT2NativeDir = fileURLToPath(new URL('./native/', import.meta.url));
