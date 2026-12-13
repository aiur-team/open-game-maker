import { z } from 'zod';

import { IsoTime } from './api.js';
import { StableIdSchema } from './design-log.js';

// Each character of a game id can take six bytes when JSON-escaped. This bound also covers base64url and the MAC.
export const MAX_PAIR_CLAIM_TOKEN_LENGTH = 128 * 1024;

export const DeviceIdSchema = StableIdSchema.regex(/^dev_/u);
export const DeviceKindSchema = z.enum(['miyoo', 'steamdeck', 'other']);
export const DevicePublicKeySchema = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u);
export const PairGameIdsSchema = z.array(z.string().min(1).max(200)).min(1).max(64);

const DeviceNameSchema = z.string().trim().min(1).max(60);
const ClaimTokenSchema = z
  .string()
  .max(MAX_PAIR_CLAIM_TOKEN_LENGTH)
  .regex(/^ogp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u);
const DeviceApiBaseSchema = z.url({ protocol: /^https?$/u });

export const PairTokenRequestSchema = z.strictObject({
  gameIds: PairGameIdsSchema,
  exportId: z.string().max(200).optional(),
  ttlDays: z.number().int().min(1).max(30).default(30),
});
export const PairTokenResponseSchema = z.strictObject({ claimToken: ClaimTokenSchema, expiresAt: IsoTime });

export const PairJsonSchema = z.strictObject({
  v: z.literal(1),
  claimToken: ClaimTokenSchema,
  apiBase: DeviceApiBaseSchema,
  expiresAt: IsoTime,
  account: z.string().min(1).max(80),
});

export const PairClaimRequestSchema = z.strictObject({
  claimToken: z.string().min(1).max(MAX_PAIR_CLAIM_TOKEN_LENGTH),
  deviceId: DeviceIdSchema,
  publicKey: DevicePublicKeySchema,
  name: DeviceNameSchema,
  kind: DeviceKindSchema,
  runtime: z.string().max(60),
});

export const PairClaimResponseSchema = z.strictObject({
  deviceToken: z.string().regex(/^ogd1\.dev_[0-7][0-9A-HJKMNP-TV-Z]{25}\.[A-Za-z0-9_-]{43}$/u),
  deviceId: DeviceIdSchema,
  userId: z.string().min(1),
  displayName: z.string().min(1),
  apiBase: DeviceApiBaseSchema,
});

export const DeviceSummarySchema = z.strictObject({
  deviceId: DeviceIdSchema,
  name: DeviceNameSchema,
  kind: DeviceKindSchema,
  runtime: z.string().max(60).nullable(),
  pairedVia: z.enum(['bundle', 'device_code', 'file']),
  createdAt: IsoTime,
  lastSeenAt: IsoTime.nullable(),
});
export const DeviceListResponseSchema = z.strictObject({ devices: z.array(DeviceSummarySchema) });
export const DevicePatchSchema = z.strictObject({ name: DeviceNameSchema });

export type DeviceKind = z.infer<typeof DeviceKindSchema>;
export type PairTokenRequest = z.infer<typeof PairTokenRequestSchema>;
export type PairTokenResponse = z.infer<typeof PairTokenResponseSchema>;
export type PairJson = z.infer<typeof PairJsonSchema>;
export type PairClaimRequest = z.infer<typeof PairClaimRequestSchema>;
export type PairClaimResponse = z.infer<typeof PairClaimResponseSchema>;
export type DeviceSummary = z.infer<typeof DeviceSummarySchema>;
export type DeviceListResponse = z.infer<typeof DeviceListResponseSchema>;
export type DevicePatch = z.infer<typeof DevicePatchSchema>;

export function devicesPath(deviceId?: string): string {
  return deviceId === undefined ? '/me/devices' : `/me/devices/${encodeURIComponent(deviceId)}`;
}

export const devicesSchemas = {
  'devices.pair-json.v1': PairJsonSchema,
  'devices.pair-claim.request.v1': PairClaimRequestSchema,
  'devices.pair-claim.response.v1': PairClaimResponseSchema,
  'devices.list.v1': DeviceListResponseSchema,
} satisfies Record<string, z.ZodType>;
