import { randomUUID } from 'node:crypto';

import type { AuthEnv } from './env.js';

export const advancedOptions = (publicApi?: NonNullable<AuthEnv['publicApi']>) => ({
  ...(publicApi && { useSecureCookies: true, crossSubDomainCookies: { enabled: true, domain: publicApi.domain } }),
  // Better Auth's own sign-in limit counts by the address clientIp() reads, not by a proxy's.
  ipAddress: { ipAddressHeaders: ['x-nf-client-connection-ip', 'x-forwarded-for'] },
  database: { generateId: ({ model }: { model: string }) => (model === 'user' ? `u_${randomUUID()}` : randomUUID()) },
});
