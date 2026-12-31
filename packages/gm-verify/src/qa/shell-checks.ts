/** The pure half of `gm qa sound-resume` and `gm qa two-devices`: what was measured, and what that proves. */
import { gunzipSync } from 'node:zlib';

export type ShellCheckName = 'sound-resume' | 'two-devices';

/** `inconclusive` when the thing to check never happened: a silent game, or one that never saved. */
export type ShellCheck = {
  verdict: 'pass' | 'fail' | 'inconclusive';
  reasons: string[];
  measured: Record<string, unknown>;
};

/** Sample peaks up to this are silence (about -54 dBFS). */
export const SILENCE = 0.002;
/** After the tap, sound has to be back within this time. */
export const RESUME_MS = 2_000;

export type Interruption = {
  /** How the sound was stopped. */
  name: string;
  /** Milliseconds from the player's tap until sound was heard again; null when it was not in time. */
  backAfterMs: number | null;
};

/** `heardBefore` is the loudest sample of the game before anything stopped it. */
export function judgeSoundResume(heardBefore: number, interruptions: readonly Interruption[]): ShellCheck {
  const measured = { heardBefore, interruptions };
  if (heardBefore <= SILENCE || !interruptions.length)
    return { verdict: 'inconclusive', reasons: ['the game made no sound before the interruption'], measured };
  const silent = interruptions.filter((item) => item.backAfterMs === null);
  const reasons = silent.map((item) => `no sound within ${RESUME_MS / 1000} s of a tap in the game after ${item.name}`);
  return { verdict: reasons.length ? 'fail' : 'pass', reasons, measured };
}

export type Device = 'first' | 'second';
export type DeviceSaves = {
  /** Saves that reached the cloud. */
  saved: number;
  /** Saves the app kept back, because it asked and heard that the other device holds the lease. */
  heldBack: number;
  /** Saves sent although the other device held the lease. */
  overLease: number;
};

type Reply = { status: number; body: unknown } | { status: 200; body: Buffer; headers: Record<string, string> };

/** The save server's rules for one account and one game: one device at a time holds the lease and may save. */
export function createSaveServer() {
  const slots = new Map<string, { revision: number; payload: Buffer; headers: Record<string, string> }>();
  const devices: Record<Device, DeviceSaves> = {
    first: { saved: 0, heldBack: 0, overLease: 0 },
    second: { saved: 0, heldBack: 0, overLease: 0 },
  };
  let holder: Device | undefined;

  const lease = (device: Device, heartbeat: boolean, takeover: boolean): Reply => {
    const free = holder === undefined || holder === device;
    if (heartbeat ? holder !== device : !free && !takeover) {
      if (!heartbeat) devices[device].heldBack += 1;
      return { status: heartbeat ? 423 : 409, body: { heldBy: holder ?? null } };
    }
    holder = device;
    return { status: 200, body: { expiresAt: new Date(Date.now() + 30_000).toISOString() } };
  };

  const put = (device: Device, slotId: string, headers: Record<string, string>, payload: Buffer): Reply => {
    if (holder !== device) {
      devices[device].overLease += 1;
      return { status: 423, body: { heldBy: holder ?? null } };
    }
    const head = slots.get(slotId)?.revision ?? 0;
    if (Number(headers['if-match'] ?? 0) !== head) return { status: 409, body: { headRevision: head } };
    slots.set(slotId, { revision: head + 1, payload, headers });
    devices[device].saved += 1;
    return { status: 200, body: { revision: head + 1 } };
  };

  return {
    devices,
    /** Answers one request below `/saves`; `path` is what follows it. */
    answer(
      device: Device,
      request: { method: string; path: string; headers: Record<string, string>; payload: Buffer | null },
    ): Reply {
      const { method, path, headers, payload } = request;
      if (path.startsWith('/lease')) {
        const { takeover } = JSON.parse(payload?.toString() || '{}') as { takeover?: boolean };
        return lease(device, path.endsWith('/heartbeat'), takeover === true);
      }
      if (!path) {
        const updatedAt = new Date().toISOString();
        const listed = [...slots].map(([slotId, { revision }]) => ({
          slotId,
          headRevision: revision,
          updatedAt,
          status: 'ok',
          olderCompatible: [revision],
          earlierRevisions: [],
        }));
        return { status: 200, body: { slots: listed } };
      }
      const slotId = path.slice(1);
      if (method === 'PUT') return put(device, slotId, headers, payload ?? Buffer.alloc(0));
      const slot = slots.get(slotId);
      if (!slot) return { status: 404, body: { error: 'save_not_found' } };
      const kept = ['x-save-schema', 'x-save-branch', 'x-save-build', 'x-save-format']
        .filter((name) => slot.headers[name] !== undefined)
        .map((name) => [name, slot.headers[name]]);
      /* The real server sends the save gzipped and the browser unzips it; a routed reply is handed over as it is. */
      const gzipped = slot.headers['content-encoding'] === 'gzip';
      return {
        status: 200,
        body: gzipped ? gunzipSync(slot.payload) : slot.payload,
        headers: {
          ...(Object.fromEntries(kept) as Record<string, string>),
          'content-type': 'application/octet-stream',
          'x-save-revision': String(slot.revision),
        },
      };
    },
  };
}

export function judgeTwoDevices(
  devices: Record<Device, DeviceSaves>,
  saveFailedShown: Record<Device, boolean>,
): ShellCheck {
  const { first, second } = devices;
  const measured = { devices, saveFailedShown };
  const reasons: string[] = [];
  for (const device of ['first', 'second'] as const)
    if (saveFailedShown[device]) reasons.push(`the ${device} device showed "Save failed"`);
  if (!second.saved && second.heldBack + second.overLease)
    reasons.push('the second device, which the player was using, could not save');
  if (first.overLease) reasons.push(`the first device sent ${first.overLease} saves over the second one's lease`);
  if (reasons.length) return { verdict: 'fail', reasons, measured };
  if (!second.saved) return { verdict: 'inconclusive', reasons: ['the second device never tried to save'], measured };
  if (!first.heldBack)
    return { verdict: 'inconclusive', reasons: ['the first device never tried to save after that'], measured };
  return { verdict: 'pass', reasons, measured };
}
