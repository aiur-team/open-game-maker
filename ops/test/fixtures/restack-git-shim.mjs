import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function writeGitShim(shim, realGit, interceptFetch = false) {
  const fetch = interceptFetch ? '-n ${fetch:-} || ' : '';
  writeFileSync(
    join(shim, 'git'),
    `#!/usr/bin/env bash
push= atomic= fetch=
for arg in "$@"; do
  [[ $arg != push ]] || push=1
  [[ $arg != --atomic ]] || atomic=1
  [[ $arg != fetch ]] || fetch=1
done
if [[ ${fetch}( -n \${push:-} && -n \${atomic:-} ) ]]; then exec node "$0.cjs" "$@"; fi
exec '${realGit.replaceAll("'", "'\\''")}' "$@"
`,
    { mode: 0o755 },
  );
}
