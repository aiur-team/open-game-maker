/**
 * A play token (#3324): `<base64url(JSON {g, v, u, exp})>.<base64url(HMAC-SHA256(secret, first part))>`. The API signs
 * it (services/api/src/play-tokens) after its game-access check; the Worker only checks the signature and expiry.
 */
export type PlayClaims = { g: string; v: string; u: string; exp: number };

const TOKEN = /^([A-Za-z0-9_-]{1,1024})\.([A-Za-z0-9_-]{43})$/u;

const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));

/** The claims of a token signed with `secret` and not yet expired at `nowSeconds`, else null. */
export async function verifyPlayToken(token: string, secret: string, nowSeconds: number): Promise<PlayClaims | null> {
  const match = TOKEN.exec(token);
  if (!match || !secret) return null;
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const valid = await crypto.subtle.verify('HMAC', key, fromBase64Url(match[2]!), new TextEncoder().encode(match[1]));
    if (!valid) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(match[1]!))) as Partial<PlayClaims>;
    if (
      typeof claims.g !== 'string' ||
      typeof claims.v !== 'string' ||
      typeof claims.u !== 'string' ||
      typeof claims.exp !== 'number' ||
      !(claims.exp > nowSeconds)
    )
      return null;
    return claims as PlayClaims;
  } catch {
    return null;
  }
}
