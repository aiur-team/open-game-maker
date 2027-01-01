export function parseUnits(text: string, microUsdPerUnit: number): number | null {
  const value = text.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || value.length > 64 || !Number.isSafeInteger(microUsdPerUnit) || microUsdPerUnit <= 0) return null;

  const fractional = match[2] ?? '';
  const scale = 10n ** BigInt(fractional.length);
  const units = BigInt(match[1]!) * scale + BigInt(fractional || '0');
  const scaledMicroUsd = units * BigInt(microUsdPerUnit);
  if (scaledMicroUsd % scale !== 0n) return null;

  const microUsd = scaledMicroUsd / scale;
  return microUsd <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(microUsd) : null;
}

export function formatEditableUnits(microUsd: number, microUsdPerUnit: number): string {
  return String(microUsd / microUsdPerUnit);
}

const DOLLAR = 1_000_000;

/** An amount as people read it: $3.50. */
export const dollars = (microUsd: number) => `$${(microUsd / DOLLAR).toFixed(2)}`;

/** An amount to edit: $10. */
export const dollarText = (microUsd: number) => `$${formatEditableUnits(microUsd, DOLLAR)}`;

/** `null` when it is no amount. */
export const parseDollars = (text: string) => parseUnits(text.trim().replace(/^\$/u, ''), DOLLAR);
