import type {
  ActivityEvent,
  DesignDoc,
  EditorCommand,
  GameManifest,
  IngestResponse,
  MemberJob,
  Patch,
  ReapplyReport,
  PlaySnapshot,
  PlaySnapshotWithSave,
  SaveData,
  SaveRevision,
  SaveSlot,
  SceneDoc,
  Transaction,
} from '@ogm/contracts/browser';
import type { Scenery } from '@ogm/contracts/scenery';
import {
  PlaySnapshotSaveSchema,
  SaveRevisionSchema,
  savesListPath,
  savesPath,
  snapshotsPath,
  type SaveListQuery,
} from '@ogm/contracts/browser';
import { PatchTooLargeError, validatePatches } from '@ogm/design-log/browser';

import { api, ApiError, apiFetch, sse } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { createStableId } from './transactions';

export function requestArtifactAccess(
  gameId: string,
  buildId: string,
  snapshotId?: string,
): Promise<{ allowed: boolean }> {
  return api('/artifacts/access', { method: 'POST', json: { gameId, buildId, ...(snapshotId ? { snapshotId } : {}) } });
}

export async function requestSceneGrant(
  gameId: string,
  buildId: string,
  snapshotId?: string,
): Promise<{ grant: string }> {
  /* A snapshot's grant is bound to that snapshot's build. */
  const query = new URLSearchParams({ build: buildId, ...(snapshotId ? { snapshot: snapshotId } : {}) });
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('scene access timed out'));
    }, 3_000);
  });
  try {
    return await Promise.race([
      api<{ grant: string }>(`/games/${encodeURIComponent(gameId)}/scene-access?${query}`, {
        signal: controller.signal,
      }),
      deadline,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export type GameMetadata = {
  id: string;
  ownerId: string;
  canEdit?: boolean;
  canManageRelease?: boolean;
  releaseState?: 'released' | 'coming_soon';
  title: string;
  slug?: string | null;
  visibility: 'listed' | 'private';
  repoVisibility: 'public' | 'private';
  demo?: boolean;
  logoUrl?: string;
  logoInArt?: boolean;
  logoStatus?: import('../../routes/games/types').GameSummary['logoStatus'];
  coverUrl?: string;
  loadingUrls?: { portrait?: string; landscape: string };
  loadingMusicUrl?: string;
  /** A gallery belongs to this exact build, not necessarily the running preview. */
  uiLibrary?: string;
  uiLibraryBuildId?: string;
  loadingImages?: {
    portrait?: import('../../routes/games/types').DisplayImage;
    landscape: import('../../routes/games/types').DisplayImage;
  };
  coverImage?: import('../../routes/games/types').DisplayImage;
  logoImage?: import('../../routes/games/types').DisplayImage;
  slotImages?: import('../../routes/games/types').GameSummary['slotImages'];
};

export type DesignSnapshot = {
  rev: number;
  buildId: string;
  branchId?: string;
  doc: DesignDoc;
  wasmRuntime?: GameManifest['wasmRuntime'];
  snapshotPermit?: string;
  snapshotPublic?: boolean;
};
export const NO_BUILD_ID = 'build_00000000000000000000000000';
export type ScenerySource = {
  scene: Scenery;
  assets: { id: string; path: string; url: string; sha256: string }[];
  updatedAt?: string;
};
export type FallbackPalette = { mode: 'request'; palette: GameManifest['palette'] };
export type EditorPreview = { ticket: string; branchId?: string; buildId: string; createdAt: string };
export type EditorStage = { kind: 'image' | 'clip'; url: string; poster?: string; at?: string };
export type Lease = { token: number; expiresAt: string };
export type TransactionBody = {
  baseRev: number;
  leaseToken: number;
  kind: 'manual';
  label: string;
  baseBuildId: string;
  commands: EditorCommand[];
  patches: Patch[];
  inverse: Patch[];
  sessionId: string;
};

export type TransactionPostResult =
  | { ok: true; rev: number; inverseCommands?: EditorCommand[] }
  | { ok: false; kind: 'conflict'; headRev: number }
  | { ok: false; kind: 'lease-lost'; holder: string }
  | { ok: false; kind: 'retryable'; message: string }
  | { ok: false; kind: 'asset-unavailable'; message: string }
  | { ok: false; kind: 'invalid'; reason: 'patch_too_large' | 'invalid_patches' }
  | { ok: false; kind: 'failure'; status: number; message: string };

export type LeaseResult =
  | { ok: true; lease: Lease }
  | { ok: false; kind: 'lease-lost'; holder: string }
  | { ok: false; kind: 'retryable'; message: string }
  | { ok: false; kind: 'failure'; status: number; message: string };

export type OptionalCapability<T> = { available: true; value: T } | { available: false };
export type PublishedRelease = { gameId: string; buildId: string; id?: string; version?: string };
export type PublishedCapability =
  | { available: false }
  | { available: true; modified: false; etag?: string }
  | { available: true; modified: true; etag?: string; value: PublishedRelease };

export function getGame(gameId: string): Promise<GameMetadata> {
  return api(`/games/${segment(gameId)}`);
}

export function postAnalyticsEvent(event: ActivityEvent): Promise<IngestResponse> {
  return api('/analytics/events', { method: 'POST', json: { events: [event] } });
}

export async function getDesignSnapshot(gameId: string, branch: string, signal?: AbortSignal): Promise<DesignSnapshot> {
  const snapshot = await api<Omit<DesignSnapshot, 'buildId'> & { buildId: string | null }>(
    branchPath(gameId, branch, '/design'),
    signal ? { signal } : undefined,
  );
  return { ...snapshot, buildId: snapshot.buildId ?? NO_BUILD_ID };
}

/** Shipped values plus creator-created entity baselines, at the current branch revision. */
export function getEditorBaseline(
  gameId: string,
  branch: string,
): Promise<{ rev: number; doc: DesignDoc; overrides: string[] }> {
  return api(branchPath(gameId, branch, '/editor/baseline'));
}

/** One build's own design, for a link that names the build to play rather than the branch head. */
export function getBuildDesign(gameId: string, buildId: string, snapshotId?: string): Promise<DesignSnapshot> {
  return api(
    `/games/${segment(gameId)}/builds/${segment(buildId)}/design${snapshotId ? `?snapshot=${encodeURIComponent(snapshotId)}` : ''}`,
  );
}

export function getScenerySource(gameId: string, branch = 'main', buildId?: string): Promise<ScenerySource> {
  return api(
    `/games/${segment(gameId)}/scenery/source?branch=${encodeURIComponent(branch)}${buildId ? `&build=${encodeURIComponent(buildId)}` : ''}`,
  );
}

/** The game's scene documents, each with who wrote its head revision. */
export function getEditorScenes(
  gameId: string,
  signal?: AbortSignal,
): Promise<{
  scenes: {
    id: string;
    rev: number;
    author: string;
    updatedAt: string;
    ticket?: string;
    agents: Record<string, number>;
  }[];
}> {
  return api(`/games/${segment(gameId)}/editor/scenes`, { signal });
}

/** A scene document as the map maker opens it (#1209): its head, who wrote it, and the facing images of its sprites. */
export type EditorScene = {
  rev: number;
  doc: SceneDoc;
  author: string | null;
  sprites: Record<string, { facings: Record<string, string> }>;
  models?: Record<string, string>;
};

export function getEditorScene(gameId: string, scene: string, signal?: AbortSignal): Promise<EditorScene> {
  return api(`/games/${segment(gameId)}/editor/scenes/${segment(scene)}`, { signal });
}

/** Start a blank model scene; the server owns its game identity and first revision. */
export function createEditorScene(
  gameId: string,
  scene: string,
  signal?: AbortSignal,
): Promise<{ rev: number; doc: SceneDoc }> {
  return api(`/games/${segment(gameId)}/editor/scenes/${segment(scene)}`, { method: 'POST', signal });
}

/** Save the creator's edits as a revision on the shared scene; the head comes back with their units locked. */
export function saveEditorScene(
  gameId: string,
  scene: string,
  body: { baseRev: number; doc: SceneDoc; label?: string },
): Promise<{ rev: number; doc: SceneDoc; saved: boolean }> {
  return api(`/games/${segment(gameId)}/editor/scenes/${segment(scene)}/revisions`, {
    method: 'POST',
    json: body,
    signal: AbortSignal.timeout(15_000),
  });
}

export function getFallbackPalette(gameId: string): Promise<FallbackPalette> {
  return api(`/games/${segment(gameId)}/editor/fallback`);
}

export function getEditorPreviews(gameId: string): Promise<{ previews: EditorPreview[] }> {
  return api(`/games/${segment(gameId)}/editor/previews`);
}

export function getEditorStage(gameId: string, branch: string): Promise<{ stage: EditorStage | null }> {
  return api(`/games/${segment(gameId)}/editor/stage?branch=${encodeURIComponent(branch)}`);
}

export function getPreviewDesign(
  gameId: string,
  ticket: string,
  buildId: string,
): Promise<Pick<DesignSnapshot, 'rev' | 'doc' | 'wasmRuntime'>> {
  return api(`/games/${segment(gameId)}/previews/${segment(ticket)}/design?buildId=${encodeURIComponent(buildId)}`);
}

export async function acquireLease(gameId: string, branch: string, sessionId: string): Promise<LeaseResult> {
  return leaseCall(branchPath(gameId, branch, '/lease'), { method: 'POST', json: { sessionId } });
}

export async function heartbeatLease(
  gameId: string,
  branch: string,
  sessionId: string,
  token: number,
): Promise<LeaseResult> {
  return leaseCall(branchPath(gameId, branch, '/lease/heartbeat'), {
    method: 'POST',
    json: { sessionId, token },
  });
}

export async function releaseLease(
  gameId: string,
  branch: string,
  sessionId: string,
  token: number,
): Promise<LeaseResult> {
  return leaseCall(branchPath(gameId, branch, '/lease'), {
    method: 'DELETE',
    json: { sessionId, token },
  });
}

export async function postTransaction(
  gameId: string,
  branch: string,
  body: TransactionBody,
  signal?: AbortSignal,
): Promise<TransactionPostResult> {
  try {
    for (const candidate of [body.patches, body.inverse]) {
      const validation = validatePatches(candidate);
      if (!validation.ok) return { ok: false, kind: 'invalid', reason: 'invalid_patches' };
    }
  } catch (error) {
    if (error instanceof PatchTooLargeError) return { ok: false, kind: 'invalid', reason: 'patch_too_large' };
    throw error;
  }

  try {
    return await api<{ rev: number; inverseCommands?: EditorCommand[] }>(branchPath(gameId, branch, '/transactions'), {
      method: 'POST',
      json: body,
      signal,
      headers: { 'x-ogm-asset-lock-recovery': 'snapshot-v1' },
    }).then(({ rev, inverseCommands }) => ({
      ok: true as const,
      rev,
      ...(inverseCommands ? { inverseCommands } : {}),
    }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      return { ok: false, kind: 'conflict', headRev: numberField(error.body, 'headRev') };
    }
    if (error instanceof ApiError && error.status === 423) {
      return { ok: false, kind: 'lease-lost', holder: stringField(error.body, 'holder', 'other-session') };
    }
    if (
      error instanceof ApiError &&
      error.status === 422 &&
      stringField(error.body, 'error', '') === 'slot_asset_refused'
    ) {
      return {
        ok: false,
        kind: 'asset-unavailable',
        message: 'This asset could not be added. Choose another or report it, then retry your changes.',
      };
    }
    if (
      error instanceof ApiError &&
      error.status === 503 &&
      stringField(error.body, 'error', '') === 'slot_asset_unavailable'
    ) {
      return {
        ok: false,
        kind: 'asset-unavailable',
        message: 'Could not save this asset. Please try your changes again.',
      };
    }
    if (error instanceof ApiError) {
      return { ok: false, kind: 'failure', status: error.status, message: error.message };
    }
    return { ok: false, kind: 'retryable', message: error instanceof Error ? error.message : 'network error' };
  }
}

export type InstanceResetRequest = {
  baseRev: number;
  leaseToken: number;
  sessionId: string;
  groups: { controlId: string; prefab: string; entityIds: string[] }[];
  resets: Extract<EditorCommand, { op: 'reset' }>[];
};
export function resetInstanceCount(
  gameId: string,
  branch: string,
  body: InstanceResetRequest,
): Promise<{ transaction: Transaction; doc: DesignDoc; inverseCommands: EditorCommand[] }> {
  return api(branchPath(gameId, branch, '/editor/instance-count/reset'), { method: 'POST', json: body });
}

export function openTransactionStream(gameId: string, branch: string, after: number): EventSource {
  return sse(`${branchPath(gameId, branch, '/transactions')}?after=${encodeURIComponent(String(after))}`);
}

export function listJobs(gameId: string): Promise<{ jobs: MemberJob[] }> {
  return api(`/jobs?gameId=${encodeURIComponent(gameId)}`);
}

export function getOptionalSaves(
  gameId: string,
  query?: SaveListQuery,
  expectedUserId?: string,
): Promise<OptionalCapability<{ slots: SaveSlot[] }>> {
  const path = query === undefined ? savesPath(gameId) : savesListPath(gameId, query);
  return saveRequest((signal) =>
    optionalApi(path, { signal, cache: 'no-store', headers: saveAccountHeaders(expectedUserId) }),
  );
}

export type SaveContext = {
  /** The branch (`main` or a branch id) and build the player is running. */
  branch: string;
  buildId: string;
  releaseId?: string;
  /** The account that started play, which can differ from the current browser session. */
  expectedUserId?: string;
  migratedFromRevision?: number;
};

function saveAccountHeaders(expectedUserId: string | undefined): Record<string, string> {
  return expectedUserId === undefined ? {} : { 'x-ogm-expected-user-id': expectedUserId };
}

function saveRequest<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  return withDeadline(new AbortController().signal, request);
}

/** The browser has already gunzipped the body: the API serves the bytes with `content-encoding: gzip`. */
export async function getSave(
  gameId: string,
  slotId: SaveSlot['slotId'],
  revision?: number,
  expectedUserId?: string,
): Promise<SaveData<unknown>> {
  const path = savesPath(gameId, slotId);
  return saveRequest(async (signal) => {
    const response = await apiFetch(revision === undefined ? path : `${path}?revision=${revision}`, {
      signal,
      cache: 'no-store',
      headers: saveAccountHeaders(expectedUserId),
    });
    if (!response.ok) throw new ApiError(response.status, undefined);
    return JSON.parse(await response.text()) as SaveData<unknown>;
  });
}

/** Takes this device's play lease, then writes one gzipped revision; `headRevision` 0 creates the slot. */
export async function putSave(
  gameId: string,
  slotId: SaveSlot['slotId'],
  payload: SaveData<unknown>,
  headRevision: number | undefined,
  context: SaveContext,
): Promise<{ revision: number }> {
  const deviceId = saveDeviceId();
  const headers = saveAccountHeaders(context.expectedUserId);
  await saveRequest((signal) =>
    api(`${savesPath(gameId)}/lease`, { method: 'POST', json: { deviceId, tabId }, signal, headers }),
  );
  return saveRequest(async (signal) =>
    api(savesPath(gameId, slotId), {
      method: 'PUT',
      signal,
      headers: {
        ...headers,
        'content-type': 'application/octet-stream',
        'content-encoding': 'gzip',
        'if-match': String(headRevision ?? 0),
        'idempotency-key': `${deviceId}:${randomSequence()}`,
        'x-save-schema': String(payload.saveSchemaVersion),
        'x-save-branch': context.branch,
        'x-save-build': context.buildId,
        ...(context.releaseId === undefined ? {} : { 'x-save-release': context.releaseId }),
        'x-save-reason': saveReason(payload),
        ...(context.migratedFromRevision === undefined
          ? {}
          : { 'x-save-migrated-from': String(context.migratedFromRevision) }),
      },
      body: await gzipJson({
        saveSchemaVersion: payload.saveSchemaVersion,
        data: payload.data,
        thumbnail: payload.thumbnail,
      }),
    }),
  );
}

/** Keeps one named moment of play (#2330); never a save slot. */
export function createPlaySnapshot(
  gameId: string,
  snapshot: {
    buildId: string;
    name: string;
    save: SaveData<unknown>;
    sourceSnapshotId?: string;
    editorDesign?: DesignSnapshot;
    playingDesign?: DesignSnapshot;
    snapshotPermit?: string;
  },
): Promise<PlaySnapshot> {
  const { saveSchemaVersion, data, thumbnail } = snapshot.save;
  return api(snapshotsPath(gameId), {
    method: 'POST',
    json: {
      buildId: snapshot.buildId,
      name: snapshot.name,
      ...(snapshot.sourceSnapshotId ? { sourceSnapshotId: snapshot.sourceSnapshotId } : {}),
      ...(snapshot.editorDesign ? { editorDesign: snapshot.editorDesign } : {}),
      ...(snapshot.playingDesign ? { playingDesign: snapshot.playingDesign } : {}),
      ...(snapshot.snapshotPermit ? { snapshotPermit: snapshot.snapshotPermit } : {}),
      /* A picture the route would refuse is left off rather than losing the moment. */
      save: {
        saveSchemaVersion,
        data,
        ...(PlaySnapshotSaveSchema.shape.thumbnail.safeParse(thumbnail).success && thumbnail ? { thumbnail } : {}),
      },
    },
  });
}

export function getPlaySnapshot(gameId: string, snapshotId: string): Promise<PlaySnapshotWithSave> {
  return api(snapshotsPath(gameId, snapshotId), { cache: 'no-store' });
}

/** The SDK adds why it saved (`pause`, `interval`...) to each save.write; the bridge passes it through untyped. */
function saveReason(payload: SaveData<unknown>): SaveRevision['reason'] {
  const parsed = SaveRevisionSchema.shape.reason.safeParse((payload as { reason?: unknown }).reason);
  return parsed.success ? parsed.data : 'checkpoint';
}

function gzipJson(value: unknown): Promise<ArrayBuffer> {
  const stream = new Response(JSON.stringify(value)).body!.pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

const DEVICE_KEY = 'ogm:saves:device';
const tabId = createStableId('tab_');
let memoryDeviceId: string | undefined;

/** One id per browser, shared by its tabs; without storage it lasts for this page. */
function saveDeviceId(): string {
  try {
    const stored = localStorage.getItem(DEVICE_KEY);
    if (stored !== null) return stored;
    const deviceId = createStableId('device_');
    localStorage.setItem(DEVICE_KEY, deviceId);
    return deviceId;
  } catch {
    memoryDeviceId ??= createStableId('device_');
    return memoryDeviceId;
  }
}

/**
 * The API replays a write whose device and sequence it has seen, so tabs sharing a device must never pick the same
 * sequence: a random 53-bit one keeps them apart without a shared counter.
 */
function randomSequence(): number {
  const [high, low] = globalThis.crypto.getRandomValues(new Uint32Array(2));
  return (high! & 0x1fffff) * 2 ** 32 + low!;
}

export async function getOptionalPublished(gameId: string, etag?: string): Promise<PublishedCapability> {
  const response = await apiFetch(`/games/${segment(gameId)}/published`, {
    headers: etag === undefined ? undefined : { 'if-none-match': etag },
  });
  const nextEtag = response.headers.get('etag') ?? undefined;
  if (response.status === 304) return { available: true, modified: false, etag: nextEtag ?? etag };
  if (response.status === 404) return { available: false };
  if (!response.ok) throw new ApiError(response.status, undefined);
  const { buildId, releaseId, version } = (await response.json()) as {
    buildId: string;
    releaseId?: string;
    version?: string;
  };
  return { available: true, modified: true, etag: nextEtag, value: { gameId, buildId, id: releaseId, version } };
}

export function getOptionalReapply(
  gameId: string,
  branch: string,
  fromBuildId: string,
  toBuildId: string,
): Promise<OptionalCapability<ReapplyReport>> {
  const query = new URLSearchParams({ from: fromBuildId, to: toBuildId });
  return optionalApi(`${branchPath(gameId, branch, '/reapply')}?${query}`);
}

export function submitReapply(
  gameId: string,
  branch: string,
  choices: Record<string, unknown>,
): Promise<OptionalCapability<{ accepted: true }>> {
  return optionalApi(branchPath(gameId, branch, '/reapply'), { method: 'POST', json: { choices } });
}

export function parseTransactionEvent(event: MessageEvent<string>): Transaction {
  return JSON.parse(event.data) as Transaction;
}

async function leaseCall(path: string, init: RequestInit & { json: unknown }): Promise<LeaseResult> {
  try {
    const lease = await api<Lease>(path, init);
    return { ok: true, lease };
  } catch (error) {
    if (error instanceof ApiError && error.status === 423) {
      return { ok: false, kind: 'lease-lost', holder: stringField(error.body, 'holder', 'other-session') };
    }
    if (error instanceof ApiError) {
      return { ok: false, kind: 'failure', status: error.status, message: error.message };
    }
    return { ok: false, kind: 'retryable', message: error instanceof Error ? error.message : 'network error' };
  }
}

async function optionalApi<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<OptionalCapability<T>> {
  try {
    return { available: true, value: await api<T>(path, init) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { available: false };
    throw error;
  }
}

function branchPath(gameId: string, branch: string, suffix: string): string {
  return `/games/${segment(gameId)}/branches/${segment(branch)}${suffix}`;
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

function numberField(body: unknown, field: string): number {
  const value = record(body)?.[field];
  return typeof value === 'number' ? value : 0;
}

function stringField(body: unknown, field: string, fallback: string): string {
  const value = record(body)?.[field];
  return typeof value === 'string' ? value : fallback;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
