import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import type { StageInput } from '../../src/external-import/flow.js';
import { disableImportActions } from '../../src/external-import/flow-repository.js';

/** The last thing an import asks before it pushes its candidate. */
it.each([
  ['private', true],
  ['public', false],
  ['', false],
])('lets an import push only while GitHub calls its repository private, not “%s”', async (visibility, pushes) => {
  const bin = mkdtempSync(join(tmpdir(), 'ogm-import-gh-'));
  const plan = { id: 'run', planDigest: 'digest', target: { repository: 'example/lantern' } };
  const repository = {
    full_name: 'example/lantern',
    id: 7,
    visibility,
    fork: false,
    description: 'OGM import run digest',
  };
  const answer = (body: object) => `printf 'HTTP/2.0 200 OK\\r\\n\\r\\n%s' '${JSON.stringify(body)}'`;
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\ncase "$*" in */actions/permissions) ${answer({ enabled: false })} ;; *) ${answer(repository)} ;; esac\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  const asked = disableImportActions({ plan, results: {} } as unknown as StageInput, { PATH: `${bin}:/usr/bin:/bin` });
  if (pushes) await expect(asked).resolves.toBeUndefined();
  else await expect(asked).rejects.toMatchObject({ code: 'repository_collision' });
});
