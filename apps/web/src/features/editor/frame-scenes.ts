import type { GameFrame } from '@gm/host';
import type { GameToHost, SceneEntry, SceneHead } from '@ogm/contracts/browser';
import { BRIDGE_MAX_BYTES } from '@ogm/contracts/browser';

import { api } from '../../lib/api/client';
import type { MountGameFrameOptions } from './frame';

/** What the host offers a game that shows the creator's scenes. */
export const SCENE_CAPABILITIES = ['scenes', 'scenes.fields'] as const;

/** What the running build can do with a scene. */
export type FrameScenes = {
  sceneLoading?: boolean;
  /** It can start a run that holds the scene. */
  sceneTry?: boolean;
};

type SceneRequest = Extract<GameToHost, { t: 'scenes.request' }>['payload'];
type SceneOptions = Pick<
  MountGameFrameOptions,
  'gameId' | 'buildId' | 'snapshotId' | 'sceneGrant' | 'draftGrant' | 'refreshSceneGrant'
>;

/** Owns the bounded scene requests and access grants for a single running frame. */
export class FrameSceneWork {
  private closed = false;
  private rateTimer: ReturnType<typeof setTimeout> | undefined;
  private grantTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly queued: SceneRequest[] = [];
  private readonly controllers = new Set<AbortController>();
  private readonly recentRequests: number[] = [];
  private activeRequests = 0;
  private grant: string | undefined;
  private hasPlayerGrant: boolean;
  private readonly pinned: boolean;
  private frame!: Pick<GameFrame, 'on' | 'send'>;

  constructor(private readonly options: SceneOptions) {
    this.grant = options.sceneGrant ?? options.draftGrant;
    this.hasPlayerGrant = Boolean(options.sceneGrant);
    this.pinned = options.sceneGrant !== undefined && !options.refreshSceneGrant;
  }

  start(frame: Pick<GameFrame, 'on' | 'send'>): () => void {
    this.frame = frame;
    if (this.options.refreshSceneGrant && !this.closed) this.scheduleGrantRenewal();
    return frame.on('scenes.request', (request) => {
      if (this.closed) return;
      if (this.activeRequests + this.queued.length >= 8) {
        this.frame.send('scenes.result', { requestId: request.requestId, ok: false });
        return;
      }
      this.queued.push(request);
      this.drain();
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.rateTimer !== undefined) clearTimeout(this.rateTimer);
    if (this.grantTimer !== undefined) clearTimeout(this.grantTimer);
    this.queued.length = 0;
    for (const controller of this.controllers) controller.abort();
  }

  private acceptGrant(grant: string | undefined): void {
    if (this.closed || this.pinned || !grant) return;
    this.grant = grant;
    this.hasPlayerGrant = true;
  }

  private scheduleGrantRenewal(): void {
    this.grantTimer = setTimeout(() => void this.renewGrant(), this.hasPlayerGrant ? 5 * 60_000 : 30_000);
  }

  private async renewGrant(): Promise<void> {
    if (this.closed) return;
    const controller = new AbortController();
    this.controllers.add(controller);
    const timeout = setTimeout(() => controller.abort(), 8_000);
    const query = new URLSearchParams({
      build: this.options.buildId,
      ...(this.options.snapshotId ? { snapshot: this.options.snapshotId } : {}),
    });
    try {
      const result = await api<{ grant: string }>(
        `/games/${encodeURIComponent(this.options.gameId)}/scene-access?${query}`,
        { signal: controller.signal, maxResponseBytes: 4096 },
      );
      this.acceptGrant(result.grant);
    } catch {
      // Keep the last valid grant across temporary failures or replacement of the running build.
    } finally {
      clearTimeout(timeout);
      this.controllers.delete(controller);
      if (!this.closed) this.scheduleGrantRenewal();
    }
  }

  private begin(request: SceneRequest): void {
    const { requestId } = request;
    this.activeRequests++;
    const controller = new AbortController();
    this.controllers.add(controller);
    const timeout = setTimeout(() => controller.abort(), 8_000);
    const root = `/games/${encodeURIComponent(this.options.gameId)}/scenes`;
    const build = encodeURIComponent(this.options.buildId);
    const init = {
      signal: controller.signal,
      maxResponseBytes: BRIDGE_MAX_BYTES - 1024,
      ...(this.grant ? { headers: { 'x-ogm-scene-grant': this.grant } } : {}),
    };
    const result =
      request.kind === 'list'
        ? api<{ scenes: SceneEntry[]; grant?: string }>(
            `${root}?build=${build}${request.fields ? '&fields=1' : ''}`,
            init,
          ).then(({ scenes, grant }) => {
            this.acceptGrant(grant);
            return { kind: 'list' as const, scenes };
          })
        : api<{ head: SceneHead; grant?: string }>(
            `${root}/${encodeURIComponent(request.ref.scene)}?build=${build}&rev=${request.ref.rev}&hash=${request.ref.hash}`,
            init,
          ).then(({ head, grant }) => {
            this.acceptGrant(grant);
            return { kind: 'read' as const, head };
          });
    void result
      .then((payload) => {
        if (this.closed) return;
        // Include room for the envelope, so an oversized response fails instead of silently timing out.
        if (new TextEncoder().encode(JSON.stringify(payload)).length > BRIDGE_MAX_BYTES - 1024) {
          this.frame.send('scenes.result', { requestId, ok: false });
        } else this.frame.send('scenes.result', { requestId, ok: true, ...payload });
      })
      .catch(() => {
        if (!this.closed) this.frame.send('scenes.result', { requestId, ok: false });
      })
      .finally(() => {
        clearTimeout(timeout);
        this.controllers.delete(controller);
        this.activeRequests--;
        this.drain();
      });
  }

  private drain(): void {
    if (this.closed) return;
    const now = performance.now();
    while (this.recentRequests[0] !== undefined && now - this.recentRequests[0] >= 1_000) this.recentRequests.shift();
    while (this.queued.length && this.activeRequests < 4 && this.recentRequests.length < 12) {
      this.recentRequests.push(now);
      this.begin(this.queued.shift()!);
    }
    if (this.queued.length && this.recentRequests.length >= 12 && !this.rateTimer) {
      this.rateTimer = setTimeout(
        () => {
          this.rateTimer = undefined;
          this.drain();
        },
        Math.max(1, 1_001 - (now - this.recentRequests[0]!)),
      );
    }
  }
}
