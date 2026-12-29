import { envelope } from './bridge-envelope.js';
import {
  netChecksumPayloadSchema,
  netInputsPayloadSchema,
  netRecoveryPayloadSchema,
  netRecoveryRequestPayloadSchema,
  netStatePayloadSchema,
  netTimingPayloadSchema,
} from './net.js';
import { netWaitingPayloadSchema } from './net-waiting.js';

/** What the seats of a match send each other: the game sends and receives the same messages. */
export const seatMessages = [
  envelope('net.state', netStatePayloadSchema),
  envelope('net.inputs', netInputsPayloadSchema),
  envelope('net.checksum', netChecksumPayloadSchema),
  envelope('net.timing', netTimingPayloadSchema),
  envelope('net.recovery', netRecoveryPayloadSchema),
  envelope('net.recovery.request', netRecoveryRequestPayloadSchema),
] as const;

/** What a game tells the app about its own match. */
export const gameNetMessages = [envelope('net.waiting', netWaitingPayloadSchema)] as const;
