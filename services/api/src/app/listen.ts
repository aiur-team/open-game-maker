import type { Server } from 'node:http';

import { systemdSocketFd } from '@ogm/config';

interface ListenOptions {
  env?: NodeJS.ProcessEnv;
  pid?: number;
  onMismatch?: (actualPort: number | undefined) => never;
}

/**
 * Listens on the socket systemd passed under `name` (ops/systemd/ogm-api*.socket, #2377), else binds `host:port`.
 * systemd keeps the listening socket open across a restart, so requests queue in the kernel instead of being refused.
 */
export function listenOn(
  server: Pick<Server, 'listen' | 'once' | 'address'>,
  name: string,
  port: number,
  host: string,
  options: ListenOptions = {},
): 'systemd' | 'bound' {
  const fd = systemdSocketFd(name, options.pid, options.env);
  if (fd !== undefined) {
    // This runs before other listening handlers and before this listener can process requests. A stale or
    // swapped socket must not expose the internal app on the port configured for public ingress.
    server.once('listening', () => {
      const address = server.address();
      const actualPort = address && typeof address !== 'string' ? address.port : undefined;
      if (actualPort !== port || !address || typeof address === 'string' || address.address !== host) {
        if (options.onMismatch) options.onMismatch(actualPort);
        process.exit(1);
      }
    });
    server.listen({ fd });
    return 'systemd';
  }
  server.listen(port, host);
  return 'bound';
}
