/** Wire-protocol major, separate from the npm version. */
export const SDK_PROTOCOL = 1;

/** Host-side caps on ordinary bridge messages. */
export const BRIDGE_MAX_BYTES = 262_144;
export const BRIDGE_MAX_MSGS_PER_S = 120;

/** A correlated report frame has its own capture ceiling. */
export const REPORT_CAPTURE_MAX_CHARS = 3_145_728;
export const REPORT_CAPTURE_MAX_DIMENSION = 3072;
