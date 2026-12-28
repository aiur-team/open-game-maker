import type { HostToGame } from '@ogm/contracts/bridge';
import { OWNED_DATA_PLAY } from '@ogm/contracts/owned-data';

type Hello = Extract<HostToGame, { t: 'hello' }>['payload'];

/**
 * Every game is told to capture no frames for now (issue 4335): the report ring of a built SDK grows a WebKit page by a
 * Worker every 5 s. The host's own private-play rules still follow `ownedData`. A `fresh` still is one picture, only
 * when it is asked for, so it needs no ring.
 */
export function helloPayload({ hello, ownedData }: { hello: Hello; ownedData?: boolean }): Hello {
  return {
    ...hello,
    capabilities: [...new Set([...hello.capabilities, OWNED_DATA_PLAY])],
    ...(ownedData ? {} : { freshStills: true }),
  };
}
