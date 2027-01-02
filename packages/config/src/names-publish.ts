import type { EnvName } from './names.js';

export const OGM_PUBLISH_ENV_NAMES: readonly EnvName[] = [
  {
    name: 'OGM_PUBLISH_BUILD_TIMEOUT_MS',
    unit: 'gm',
    kind: 'int',
    doc: 'maximum gm publish build duration in milliseconds (default 1800000)',
  },
  {
    name: 'OGM_PUBLISH_SATURATED_LOAD_PCT',
    unit: 'gm',
    kind: 'int',
    doc: 'gm publish: 1-min load as % of cores at which game test timeouts are the host (default 200)',
  },
  {
    name: 'OGM_PUBLISH_RETRY_TEST_TIMEOUT_MS',
    unit: 'gm',
    kind: 'int',
    doc: 'gm publish: test and hook timeout of the rerun after host-load timeouts, in ms (default 300000)',
  },
  {
    name: 'OGM_PUBLISH_REMOTE_TESTS',
    unit: 'gm',
    kind: 'string',
    doc: 'gm publish: command run with <sha> <game folder> to test on a trusted machine; unset tests here',
  },
  {
    name: 'OGM_PUBLISH_REMOTE_TESTS_LABEL',
    unit: 'gm',
    kind: 'string',
    doc: 'gm publish: name of that machine in the release checks (default another machine)',
  },
  {
    name: 'OGM_PUBLISH_REMOTE_TESTS_TIMEOUT_MS',
    unit: 'gm',
    kind: 'int',
    doc: 'gm publish: wait for that result before testing here, in ms (default 600000)',
  },
  {
    name: 'OGM_INPUT_CHECK_WEBKIT',
    unit: 'api',
    kind: 'secret',
    doc: 'ws address with its secret path of the browsers on another computer, for the input check (ops/webkit-server)',
  },
  {
    name: 'OGM_UPLOAD_MIN_FREE_GB',
    unit: 'api',
    kind: 'int',
    doc: 'free disk space in GB below which uploads of finished builds are refused (default 50)',
  },
  {
    name: 'OGM_LAND_FIRST_BUILDS',
    unit: 'api',
    kind: 'bool',
    doc: "merge and publish a new game's finished first build to its maker's draft by itself (default false, #5211)",
  },
  {
    name: 'OGM_PUBLISH_COMMAND',
    unit: 'api',
    kind: 'path',
    doc: "host program that runs gm for the studio's publishes, called with gm's path and arguments; 75 means another publish of the game ran, look again (#5211)",
  },
  {
    name: 'OGM_PLAY_CHECK_COMMAND',
    unit: 'api',
    kind: 'path',
    doc: 'host program that says whether anybody plays a game, called with its id and short name; 0 nobody, 75 somebody, else unknown. An approved edit of a listed game waits for 0, also while this is empty (#5324)',
  },
];
