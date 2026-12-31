import { homedir } from 'node:os';

import { agentDesignRoutes } from './agent-design.js';
import { agentSceneRoutes } from './agent-scenes.js';
import { bundleRoutes, hookIdentityFiles, hookSecretFiles, managedTicketAccess, type SkillTarball } from './bundle.js';
import { tarGz } from './tarball.js';
import { workMessageRoutes } from './work-messages.js';
import { workProgressRoutes } from './work-progress.js';
import { workerSkillPack } from './worker-skills.js';

// Game-repo hooks call these on the API's loopback port with their daemon's hook secret; host tools use the
// internal token.
export const prefix = '/internal';

let tarball: SkillTarball | undefined;

export default bundleRoutes({
  daemonForSecret: hookSecretFiles(homedir()),
  ticketAccess: managedTicketAccess(homedir()),
  skills: () => {
    if (!tarball) {
      const pack = workerSkillPack();
      tarball = { version: pack.version, tgz: tarGz(pack.files) };
    }
    return tarball;
  },
})
  .route('/', agentDesignRoutes({ identityForSecret: hookIdentityFiles(homedir()) }))
  .route('/', workMessageRoutes)
  .route('/', workProgressRoutes)
  .route(
    '/',
    agentSceneRoutes({ identityForSecret: hookIdentityFiles(homedir()), ticketAccess: managedTicketAccess(homedir()) }),
  );
