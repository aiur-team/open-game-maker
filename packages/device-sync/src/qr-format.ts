export const scoreClaimVersion = 1;
export const scoreClaimSignatureBytes = 64;
// Version 19 QR capacity in byte mode at error correction level M.
export const MAX_SCORE_CLAIM_URL_LENGTH = 624;
// Standalone payloads have no origin to count. The sender also checks the full URL.
export const MAX_SCORE_CLAIM_PAYLOAD_LENGTH = MAX_SCORE_CLAIM_URL_LENGTH;

// QuickJS has no URL global. Validate the configured ASCII HTTP(S) origin.
export function isQrAppOrigin(appBase: string): boolean {
  const origin = /^https?:\/\/(?:[a-z\d.-]+|\[[a-f\d:.]+\])(?::(\d{1,5}))?\/?$/iu.exec(appBase);
  return origin?.[0] === appBase && !(Number(origin[1]) > 65_535);
}
