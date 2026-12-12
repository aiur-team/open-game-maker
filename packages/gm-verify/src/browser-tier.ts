import { webTierSchema } from '@ogm/contracts';

export const browserCaptureTierSchema = webTierSchema;
export type BrowserCaptureTier = (typeof browserCaptureTierSchema.options)[number];

export function requireBrowserCaptureTier(value: unknown): BrowserCaptureTier {
  const tier = browserCaptureTierSchema.safeParse(value);
  if (!tier.success) throw new TypeError('browser capture tier must be desktop, mobile, or low');
  return tier.data;
}
