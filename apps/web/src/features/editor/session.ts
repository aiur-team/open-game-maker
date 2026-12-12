import type { DesignDoc, EditorCommand, Patch, Transaction } from '@ogm/contracts/browser';
import { apply, canonical } from '@ogm/design-log/browser';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { pushToast } from '../../lib/notify/slice';
import { replayChecked, selectsCatalogueAsset } from './asset-selection';
import { previewInstanceReset } from './preview-instance-reset';
import { intentSfx, type EditorSfx } from './sfx';

import type { DesignSnapshot, InstanceResetRequest, TransactionBody, TransactionPostResult } from './api';
import { coalesceIntents, toTransactionBody, type EditorIntent, type TransactionContext } from './transactions';

export type SavedState = 'saved' | 'saving' | 'retrying' | 'not-saved' | 'read-only';

export type EditorSessionState = {
  doc: DesignDoc;
  headRev: number;
  buildId: string;
  saved: SavedState;
  readOnly: boolean;
  /** Changes when a rejected asset edit is replaced with the saved design. */
  assetRecoveryGeneration: number;
  ephemeral: boolean;
  previewBaseline?: DesignDoc;
  canUndo: boolean;
  canRedo: boolean;
  selection: string[];
  tool: string;
  error?: string;
  /** Wait until all queued changes settle; false means the editor still has unsaved work. */
  flush(timeoutMs?: number): Promise<boolean>;
  trackGesture?(work: Promise<unknown>): void;
  submit(intent: EditorIntent): Promise<void>;
  commitStroke(intents: readonly EditorIntent[], label: string): Promise<void>;
  resetInstances(input: Omit<InstanceResetRequest, 'baseRev' | 'leaseToken' | 'sessionId'>): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  receive(transaction: Transaction): void;
  loseLease(holder?: string): Promise<void>;
  setSelection(ids: readonly string[]): void;
  setTool(tool: string): void;
};

type SessionApi = {
  postTransaction(body: TransactionBody, signal?: AbortSignal): Promise<TransactionPostResult>;
  getSnapshot(signal?: AbortSignal): Promise<DesignSnapshot>;
  resetInstances?(
    input: InstanceResetRequest,
    signal?: AbortSignal,
  ): Promise<{ transaction: Transaction; doc: DesignDoc; inverseCommands: EditorCommand[] }>;
};

export type EditorSessionOptions = {
  sessionId: string;
  leaseToken: number;
  snapshot: DesignSnapshot;
  ephemeral?: boolean;
  liveEdit?: boolean;
  isActive?(): boolean;
  api: SessionApi;
  applyDesign?(doc: DesignDoc, patches: readonly Patch[], rev: number): void;
  retryDelayMs?: number;
  maxTransportRetries?: number;
  operationTimeoutMs?: number;
  /** Plays when the creator acts, before the write is queued, so the sound lands on the tap. */
  sound?(action: EditorSfx): void;
  sleep?(milliseconds: number): Promise<void>;
};

type HistoryMode = { kind: 'normal' } | { kind: 'undo'; entry: EditorIntent } | { kind: 'redo'; entry: EditorIntent };

export function createEditorSession(options: EditorSessionOptions): StoreApi<EditorSessionState> {
  let history: EditorIntent[] = [];
  let redoHistory: EditorIntent[] = [];
  let pending: EditorIntent | undefined;
  let writeQueue = Promise.resolve();
  let queueGeneration = 0;
  const gestures = new Set<Promise<unknown>>();
  let readOnlyRefreshed = false;
  let retryLeaseRefresh: (() => Promise<void>) | undefined;
  let reviewRequired = false;
  let queuedEdits = 0;
  let retained: { intent: EditorIntent; mode: HistoryMode; uncertain: boolean; baseRev: number } | undefined;
  const waiting: EditorIntent[] = [];
  const reviewIntents: EditorIntent[] = [];
  let reviewBaseline: DesignSnapshot | undefined;
  let reviewNoticeSeen = false;
  const sleep =
    options.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const withEditorDeadline = async <T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new Error('Editor request timed out'));
      }, options.operationTimeoutMs ?? 10_000);
    });
    try {
      return await Promise.race([run(abort.signal), timeout]);
    } finally {
      clearTimeout(timer);
    }
  };
  const store = createStore<EditorSessionState>((set, get) => ({
    doc: options.snapshot.doc,
    headRev: options.snapshot.rev,
    buildId: options.snapshot.buildId,
    saved: options.ephemeral ? 'not-saved' : 'saved',
    readOnly: false,
    assetRecoveryGeneration: 0,
    ephemeral: !!options.ephemeral,
    previewBaseline: options.ephemeral ? structuredClone(options.snapshot.doc) : undefined,
    canUndo: false,
    canRedo: false,
    selection: [],
    tool: 'select',
    trackGesture: (work) => {
      if (!options.liveEdit) return;
      const tracked = work.catch(() => undefined).finally(() => gestures.delete(tracked));
      gestures.add(tracked);
    },
    flush: async (timeoutMs = 15_000) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let expired = false;
      const timeout = new Promise<false>((resolve) => {
        timer = setTimeout(() => {
          expired = true;
          resolve(false);
        }, timeoutMs);
      });
      const drain = async () => {
        let retried = false;
        let retriedLeaseRefresh = false;
        for (;;) {
          await Promise.all(gestures);
          if (expired) return false;
          const observed = writeQueue;
          await observed;
          if (expired) return false;
          if (observed !== writeQueue || gestures.size) continue;
          if (reviewRequired && !reviewBaseline) {
            try {
              const latest = await withEditorDeadline((signal) => options.api.getSnapshot(signal));
              if (expired) return false;
              if (latest.rev < get().headRev) throw new Error('The design changed during refresh');
              reviewBaseline = latest;
              if (get().readOnly) readOnlyRefreshed = true;
              set({ headRev: reviewBaseline.rev, buildId: reviewBaseline.buildId });
              previewWaiting();
            } catch {
              set({ error: 'Could not refresh the design. Try Play again.' });
              return false;
            }
            if (observed !== writeQueue) continue;
          }
          if (reviewRequired && reviewBaseline && reviewNoticeSeen) {
            const baseline = reviewBaseline;
            reviewRequired = false;
            reviewNoticeSeen = false;
            reviewBaseline = undefined;
            reviewIntents.length = 0;
            if (get().readOnly) waiting.length = 0;
            set({
              doc: baseline.doc,
              headRev: baseline.rev,
              buildId: baseline.buildId,
              saved: get().readOnly ? 'read-only' : 'saved',
              error: undefined,
            });
            options.applyDesign?.(baseline.doc, [], baseline.rev);
          } else if (reviewRequired) {
            if (reviewBaseline) reviewNoticeSeen = true;
            return false;
          }
          if (!retriedLeaseRefresh && !readOnlyRefreshed && retryLeaseRefresh) {
            retriedLeaseRefresh = true;
            void enqueue(retryLeaseRefresh).catch(() => undefined);
            continue;
          }
          if (!retried && (retained || waiting.length) && !get().readOnly && !reviewRequired) {
            retried = true;
            void enqueue(drainRetained).catch(() => undefined);
            continue;
          }
          break;
        }
        const state = get();
        return (
          !reviewRequired &&
          !retained &&
          waiting.length === 0 &&
          (state.ephemeral || state.saved === 'saved' || (state.readOnly && readOnlyRefreshed))
        );
      };
      try {
        return await Promise.race([drain(), timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
    submit: (intent) => {
      if (get().readOnly) return Promise.resolve();
      cueIntent(intent);
      return enqueueEdit(() => queueIntent(intent));
    },
    commitStroke: (intents, label) => {
      if (get().readOnly) return Promise.resolve();
      cueIntent({ commands: intents.flatMap((intent) => intent.commands) });
      return enqueueEdit(() => queueIntent(coalesceIntents(intents, label)));
    },
    resetInstances: (input) =>
      enqueue(async () => {
        const before = get();
        if (before.readOnly || before.saved === 'saving' || before.saved === 'retrying') return;
        if (options.ephemeral) {
          try {
            await persist(
              previewInstanceReset(
                before.doc,
                options.snapshot.doc,
                before.previewBaseline ?? options.snapshot.doc,
                input,
                history,
                before.buildId,
              ),
              {
                kind: 'normal',
              },
            );
          } catch (error) {
            set({ saved: 'not-saved', error: error instanceof Error ? error.message : 'Could not revert instances.' });
          }
          return;
        }
        if (before.saved !== 'saved' || reviewRequired || retained || waiting.length || !options.api.resetInstances)
          return;
        set({ saved: 'saving', error: undefined });
        try {
          const request = {
            ...input,
            baseRev: before.headRev,
            leaseToken: options.leaseToken,
            sessionId: options.sessionId,
          };
          const result = options.liveEdit
            ? await withEditorDeadline((signal) => options.api.resetInstances!(request, signal))
            : await options.api.resetInstances(request);
          if (!isActive() || get().readOnly) return;
          const now = get();
          if (now.headRev !== before.headRev && now.headRev !== result.transaction.rev)
            throw new Error('The design changed. Review it and try again.');
          const intent: EditorIntent = {
            label: result.transaction.label,
            commands: result.transaction.commands,
            inverseCommands: result.inverseCommands,
            patches: result.transaction.patches,
            inverse: result.transaction.inverse,
            doc: result.doc,
            strictBefore: before.doc,
            strictBuildId: before.buildId,
          };
          set({ doc: result.doc, headRev: result.transaction.rev, saved: 'saved', error: undefined });
          recordSuccess(intent, { kind: 'normal' });
          options.applyDesign?.(result.doc, result.transaction.patches, result.transaction.rev);
        } catch (error) {
          if (!isActive() || get().readOnly) return;
          if (error instanceof ApiError && error.status === 423) {
            await becomeReadOnly(undefined, options.liveEdit);
            return;
          }
          const aborted = typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError';
          const uncertainReset =
            options.liveEdit === true &&
            !(error instanceof ApiError) &&
            (error instanceof TypeError ||
              aborted ||
              (error instanceof Error && error.message === 'Editor request timed out'));
          reviewRequired ||= uncertainReset;
          try {
            const snapshot = options.liveEdit
              ? await withEditorDeadline((signal) => options.api.getSnapshot(signal))
              : await options.api.getSnapshot();
            if (!isActive() || get().readOnly) return;
            if (snapshot.rev < get().headRev) throw new Error('The design changed during refresh', { cause: error });
            if (uncertainReset) reviewBaseline = snapshot;
            history = [];
            redoHistory = [];
            set({
              doc: snapshot.doc,
              headRev: snapshot.rev,
              buildId: snapshot.buildId,
              saved: uncertainReset ? 'not-saved' : 'saved',
              canUndo: false,
              canRedo: false,
              error: uncertainReset
                ? 'The reset could not be confirmed. Review the design, then press Play again to continue without it.'
                : error instanceof Error
                  ? error.message
                  : 'Could not revert instances.',
            });
            if (uncertainReset) previewWaiting();
            else options.applyDesign?.(snapshot.doc, [], snapshot.rev);
          } catch {
            reviewRequired ||= options.liveEdit === true;
            set({ saved: 'not-saved', error: 'Could not refresh the design after reverting instances.' });
          }
        }
      }),
    undo: () => {
      if (get().canUndo && !get().readOnly) options.sound?.('undo');
      return enqueue(async () => {
        if (retained || waiting.length || reviewRequired) return;
        const entry = history.at(-1);
        if (entry === undefined || get().readOnly) return;
        if (
          (entry.strictBuildId !== undefined && get().buildId !== entry.strictBuildId) ||
          canonical(get().doc) !== canonical(entry.doc)
        ) {
          history = [];
          redoHistory = [];
          set({
            saved: options.ephemeral ? 'not-saved' : 'saved',
            canUndo: false,
            canRedo: false,
            error: 'The design changed. Review it before undoing.',
          });
          return;
        }
        await persist(inverseIntent(entry, get().doc), { kind: 'undo', entry });
      });
    },
    redo: () => {
      if (get().canRedo && !get().readOnly) options.sound?.('undo');
      return enqueue(async () => {
        if (retained || waiting.length || reviewRequired) return;
        const entry = redoHistory.at(-1);
        if (entry === undefined || get().readOnly) return;
        let replayed: EditorIntent | undefined;
        try {
          if (entry.strictBuildId !== undefined && get().buildId !== entry.strictBuildId)
            throw new Error('The build changed. Review it before redoing.');
          replayed = replayChecked(entry, get().doc);
          await persist(replayed, { kind: 'redo', entry });
        } catch (error) {
          if (selectsCatalogueAsset(entry.commands, entry.patches, entry.beforeDoc, entry.doc)) {
            fenceAsset();
            return;
          }
          const message = error instanceof Error ? error.message : 'Could not redo.';
          if (options.liveEdit && replayed === undefined) {
            redoHistory = [];
            set({ canRedo: false, error: message });
            return;
          }
          set({ saved: 'not-saved', error: message });
        }
      });
    },
    receive: (transaction) => {
      const state = get();
      if (transaction.rev <= state.headRev) return;
      if (transaction.rev !== state.headRev + 1) {
        if (options.liveEdit) {
          reviewRequired = true;
          reviewBaseline = undefined;
          reviewNoticeSeen = false;
        }
        set({ saved: 'not-saved', error: 'Design updates arrived out of order' });
        return;
      }
      if (reviewRequired && reviewBaseline) {
        try {
          const doc = apply(reviewBaseline.doc, transaction.patches);
          reviewBaseline = { ...reviewBaseline, rev: transaction.rev, doc };
          reviewNoticeSeen = false;
          set({ headRev: transaction.rev });
          previewWaiting();
        } catch {
          reviewBaseline = undefined;
          reviewNoticeSeen = false;
          set({ saved: 'not-saved', error: 'The design changed. Try Play again to refresh it.' });
        }
        return;
      }
      if (pending !== undefined && samePatches(transaction.patches, pending.patches)) {
        set({ headRev: transaction.rev });
        return;
      }
      const doc = apply(state.doc, transaction.patches);
      set({ doc, headRev: transaction.rev });
      options.applyDesign?.(doc, transaction.patches, transaction.rev);
    },
    loseLease: (holder) => {
      if (!options.liveEdit) return becomeReadOnly(holder);
      readOnlyRefreshed = false;
      if (queuedEdits > 0 || pending || retained || waiting.length) reviewRequired = true;
      if (retained) {
        reviewIntents.push(retained.intent);
        retained = undefined;
      }
      set({ readOnly: true, saved: 'read-only' });
      return enqueue(() => becomeReadOnly(holder));
    },
    setSelection: (ids) => set({ selection: [...ids] }),
    setTool: (tool) => set({ tool }),
  }));

  function cueIntent(intent: Pick<EditorIntent, 'commands'>): void {
    if (store.getState().readOnly) return;
    const action = intentSfx(intent);
    if (action) options.sound?.(action);
  }

  function enqueue(work: () => Promise<void>): Promise<void> {
    const generation = queueGeneration;
    const run = () => (generation === queueGeneration && isActive() ? work() : Promise.resolve());
    const next = writeQueue.then(run, run);
    writeQueue = next.catch(() => undefined);
    return next;
  }

  function enqueueEdit(work: () => Promise<void>): Promise<void> {
    queuedEdits += 1;
    return enqueue(work).finally(() => {
      queuedEdits -= 1;
    });
  }

  async function queueIntent(intent: EditorIntent): Promise<void> {
    const { readOnly } = store.getState();
    if (readOnly && !options.liveEdit) return;
    if (retained || waiting.length || reviewRequired || readOnly) {
      waiting.push(intent);
      if (reviewRequired) reviewNoticeSeen = false;
      if (!reviewRequired && !readOnly) await drainRetained();
      else previewWaiting();
      return;
    }
    let current: EditorIntent;
    try {
      current = intent.beforeDoc === store.getState().doc ? intent : replayChecked(intent, store.getState().doc);
    } catch {
      if (selectsCatalogueAsset(intent.commands, intent.patches, intent.beforeDoc, intent.doc)) {
        fenceAsset();
        return;
      }
      const { doc, headRev } = store.getState();
      const message = 'Could not apply this change. Please try again.';
      store.setState({ error: message });
      options.applyDesign?.(doc, [], headRev);
      pushToast(message);
      return;
    }
    await persist(current, { kind: 'normal' });
  }

  async function drainRetained(): Promise<void> {
    if (retained) {
      const retry = retained;
      retained = undefined;
      await persist(retry.intent, retry.mode, retry.uncertain, retry.baseRev);
    }
    while (!retained && !reviewRequired && !store.getState().readOnly && waiting.length) {
      const next = waiting.shift()!;
      try {
        await persist(replayChecked(next, store.getState().doc), { kind: 'normal' });
      } catch {
        waiting.unshift(next);
        reviewRequired = true;
        reviewBaseline = {
          rev: store.getState().headRev,
          buildId: store.getState().buildId,
          doc: store.getState().doc,
        };
        reviewIntents.push(...waiting.splice(0));
        previewWaiting();
      }
    }
    if (waiting.length && (reviewRequired || store.getState().readOnly)) previewWaiting();
  }

  function previewWaiting(reason = 'Some changes could not be confirmed and remain unsaved.'): void {
    let doc = reviewBaseline?.doc ?? store.getState().doc;
    const unavailable: string[] = [];
    for (const intent of [...reviewIntents, ...waiting]) {
      try {
        doc = replayChecked(intent, doc).doc;
      } catch {
        unavailable.push(intent.label.slice(0, 100));
      }
    }
    store.setState({
      doc,
      saved: store.getState().readOnly ? 'read-only' : 'not-saved',
      error: `${reason}${unavailable.length ? ` ${unavailable.slice(0, 3).join(', ')} cannot be previewed.` : ''} Review them, then press Play again to continue without them.`,
    });
    options.applyDesign?.(doc, [], store.getState().headRev);
  }

  async function persist(
    initialIntent: EditorIntent,
    mode: HistoryMode,
    uncertain = false,
    retryBase?: number,
  ): Promise<void> {
    if (!isActive() || store.getState().readOnly || reviewRequired) return;
    let intent = initialIntent;
    let beforeDoc = store.getState().doc;
    let baseRev = retryBase ?? store.getState().headRev;
    let conflictRetried = false;
    let transportRetries = 0;
    pending = intent;
    applyOptimistic(intent);

    for (;;) {
      if (!isActive() || store.getState().readOnly) return;
      const context: TransactionContext = {
        baseRev,
        leaseToken: options.leaseToken,
        baseBuildId: store.getState().buildId,
        sessionId: options.sessionId,
      };
      const body = toTransactionBody(intent, context);
      const selectsAsset = selectsCatalogueAsset(intent.commands, intent.patches, beforeDoc, intent.doc);
      const result: TransactionPostResult = selectsAsset
        ? await postAssetTransaction(options.api, body)
        : options.liveEdit
          ? await withEditorDeadline((signal) => options.api.postTransaction(body, signal)).catch((error: unknown) => ({
              ok: false,
              kind: 'retryable',
              message: error instanceof Error ? error.message : 'Editor request failed',
            }))
          : await options.api.postTransaction(body);
      if (!isActive()) return;
      if (store.getState().readOnly) {
        if (options.liveEdit) reviewIntents.push(intent);
        return;
      }
      if (result.ok) {
        pending = undefined;
        if (result.inverseCommands !== undefined) intent = { ...intent, inverseCommands: result.inverseCommands };
        // Old servers cannot describe prior override presence. Never offer an undo that would silently keep an override.
        if (
          !options.ephemeral &&
          mode.kind !== 'undo' &&
          result.inverseCommands === undefined &&
          intent.commands.some((command) => command.op === 'set' || command.op === 'reset')
        ) {
          history = [];
          redoHistory = [];
          store.setState({ canUndo: false, canRedo: false });
        } else {
          recordSuccess(intent, mode);
        }
        store.setState({ headRev: result.rev, saved: options.ephemeral ? 'not-saved' : 'saved', error: undefined });
        options.applyDesign?.(store.getState().doc, [], result.rev);
        return;
      }
      if (result.kind === 'conflict' && !conflictRetried) {
        conflictRetried = true;
        let snapshot: DesignSnapshot;
        try {
          snapshot = selectsAsset
            ? await withDeadline(new AbortController().signal, (signal) => options.api.getSnapshot(signal))
            : options.liveEdit
              ? await withEditorDeadline((signal) => options.api.getSnapshot(signal))
              : await options.api.getSnapshot();
          if (options.liveEdit && snapshot.rev < store.getState().headRev)
            throw new Error('The design changed during refresh');
        } catch (error) {
          if (!isActive() || store.getState().readOnly) return;
          if (selectsAsset) {
            fenceAsset();
            return;
          }
          pending = undefined;
          if (options.liveEdit) retained = { intent, mode, uncertain: true, baseRev };
          store.setState({
            saved: 'not-saved',
            error: error instanceof Error ? error.message : 'Could not refresh the design',
          });
          return;
        }
        if (!isActive() || store.getState().readOnly) return;
        if (selectsAsset && snapshot.rev < Math.max(result.headRev, store.getState().headRev)) {
          fenceAsset();
          return;
        }
        const recoveredAsset = selectsAsset
          ? { assetRecoveryGeneration: store.getState().assetRecoveryGeneration + 1 }
          : {};
        // A transport failure may mean the previous POST committed even though its reply was lost.
        // Replaying it after a conflict would invent a new inverse and make undo restore the wrong state.
        if (transportRetries > 0 || uncertain) {
          reviewRequired = Boolean(options.liveEdit);
          if (reviewRequired) {
            reviewBaseline = snapshot;
            reviewIntents.push(intent);
          }
          pending = undefined;
          history = [];
          redoHistory = [];
          store.setState({
            doc: snapshot.doc,
            headRev: snapshot.rev,
            buildId: snapshot.buildId,
            saved: reviewRequired || options.ephemeral ? 'not-saved' : 'saved',
            canUndo: false,
            canRedo: false,
            ...recoveredAsset,
            error: 'The previous change could not be confirmed. Review the current design before editing again.',
          });
          if (reviewRequired) previewWaiting();
          else options.applyDesign?.(snapshot.doc, [], snapshot.rev);
          return;
        }
        if (mode.kind !== 'normal') {
          reviewRequired = Boolean(options.liveEdit);
          if (reviewRequired) {
            reviewBaseline = snapshot;
            reviewIntents.push(intent);
          }
          pending = undefined;
          history = [];
          redoHistory = [];
          store.setState({
            doc: snapshot.doc,
            headRev: snapshot.rev,
            buildId: snapshot.buildId,
            saved: reviewRequired || options.ephemeral ? 'not-saved' : 'saved',
            canUndo: false,
            canRedo: false,
            ...recoveredAsset,
            error: 'The design changed. Review it before retrying undo or redo.',
          });
          if (reviewRequired) previewWaiting();
          else options.applyDesign?.(snapshot.doc, [], snapshot.rev);
          return;
        }
        if (initialIntent.strictBefore || (initialIntent.baseValues && snapshot.buildId !== context.baseBuildId)) {
          reviewRequired = Boolean(options.liveEdit);
          if (reviewRequired) {
            reviewBaseline = snapshot;
            reviewIntents.push(intent);
          }
          pending = undefined;
          store.setState({
            doc: snapshot.doc,
            headRev: snapshot.rev,
            buildId: snapshot.buildId,
            saved: 'not-saved',
            ...recoveredAsset,
            error: 'The build changed. Review the new defaults and try again.',
          });
          if (reviewRequired) previewWaiting();
          else options.applyDesign?.(snapshot.doc, [], snapshot.rev);
          return;
        }
        try {
          intent = replayChecked(initialIntent, snapshot.doc);
        } catch {
          if (selectsAsset) {
            fenceAsset();
            return;
          }
          if (!options.liveEdit) throw new Error('Could not replay the edit on the current design');
          pending = undefined;
          reviewRequired = true;
          reviewBaseline = snapshot;
          reviewIntents.push(initialIntent);
          history = [];
          redoHistory = [];
          store.setState({
            headRev: snapshot.rev,
            buildId: snapshot.buildId,
            canUndo: false,
            canRedo: false,
          });
          previewWaiting();
          return;
        }
        pending = intent;
        beforeDoc = snapshot.doc;
        baseRev = snapshot.rev;
        store.setState({ doc: intent.doc, headRev: snapshot.rev, buildId: snapshot.buildId, saved: 'saving' });
        options.applyDesign?.(intent.doc, intent.patches, snapshot.rev);
        continue;
      }
      if (result.kind === 'conflict' && selectsAsset) {
        fenceAsset();
        return;
      }
      if (result.kind === 'lease-lost') {
        pending = undefined;
        await becomeReadOnly(result.holder, options.liveEdit, options.liveEdit ? intent : undefined);
        return;
      }
      if (result.kind === 'asset-unavailable') {
        pending = undefined;
        history = [];
        redoHistory = [];
        try {
          const snapshot = await withDeadline(new AbortController().signal, (signal) =>
            options.api.getSnapshot(signal),
          );
          if (!isActive()) return;
          if (!store.getState().readOnly) {
            if (snapshot.rev < store.getState().headRev) throw new Error('stale snapshot');
            store.setState({
              doc: snapshot.doc,
              headRev: snapshot.rev,
              buildId: snapshot.buildId,
              saved: options.ephemeral ? 'not-saved' : 'saved',
              canUndo: false,
              canRedo: false,
              assetRecoveryGeneration: store.getState().assetRecoveryGeneration + 1,
              error: result.message,
            });
            options.applyDesign?.(snapshot.doc, [], snapshot.rev);
          }
        } catch {
          if (!isActive()) return;
          if (!store.getState().readOnly) {
            reviewRequired ||= options.liveEdit === true;
            store.setState({
              saved: 'not-saved',
              readOnly: true,
              canUndo: false,
              canRedo: false,
              error: options.liveEdit
                ? 'Could not refresh the design after the asset was rejected. Try Play again to refresh it.'
                : 'Could not save this asset. Reload and try again.',
            });
          }
        }
        // Later intents were created against the rejected optimistic design; they must be retried from the snapshot.
        queueGeneration += 1;
        pushToast(store.getState().error ?? result.message);
        return;
      }
      if (selectsAsset) {
        // A disconnected POST may still finish server-side. Other failures also leave the optimistic selection unsaved.
        const uncertain =
          result.kind === 'retryable' || (result.kind === 'failure' && (result.status === 408 || result.status >= 500));
        fenceAsset(uncertain ? 'Could not confirm this asset was saved.' : undefined);
        return;
      }
      if (result.kind === 'retryable') uncertain = true;
      if (result.kind === 'retryable' && transportRetries < (options.maxTransportRetries ?? 2)) {
        transportRetries += 1;
        store.setState({ saved: 'retrying', error: result.message });
        await sleep(options.retryDelayMs ?? 500 * 2 ** (transportRetries - 1));
        if (store.getState().readOnly) {
          reviewIntents.push(intent);
          return;
        }
        continue;
      }
      pending = undefined;
      const message =
        result.kind === 'invalid' ? result.reason : result.kind === 'failure' ? result.message : 'Conflict';
      if (!options.liveEdit) {
        store.setState({ saved: 'not-saved', error: result.kind === 'retryable' ? result.message : message });
        return;
      }
      if (result.kind === 'invalid' || (result.kind === 'failure' && result.status < 500)) {
        reviewRequired = true;
        reviewIntents.push(intent);
        try {
          const snapshot = await withEditorDeadline((signal) => options.api.getSnapshot(signal));
          if (snapshot.rev < store.getState().headRev) throw new Error('The design changed during refresh');
          reviewBaseline = snapshot;
          store.setState({ doc: snapshot.doc, headRev: snapshot.rev, buildId: snapshot.buildId });
          previewWaiting(`The edit was rejected (${message}).`);
        } catch {
          store.setState({
            saved: 'not-saved',
            error: `The edit was rejected (${message}). Try Play again to refresh it.`,
          });
        }
        return;
      }
      retained = { intent, mode, uncertain: true, baseRev };
      store.setState({ saved: 'not-saved', error: message });
      return;
    }
  }

  function fenceAsset(reason = 'Could not save this asset.'): void {
    pending = undefined;
    history = [];
    redoHistory = [];
    queueGeneration += 1;
    reviewRequired ||= options.liveEdit === true;
    const message = `${reason} ${options.liveEdit ? 'Try Play again to refresh the design.' : 'Reload and try again.'}`;
    store.setState({ saved: 'not-saved', readOnly: true, canUndo: false, canRedo: false, error: message });
    pushToast(message);
  }

  function applyOptimistic(intent: EditorIntent): void {
    store.setState({ doc: intent.doc, saved: 'saving', error: undefined });
    options.applyDesign?.(intent.doc, intent.patches, store.getState().headRev);
  }

  function recordSuccess(intent: EditorIntent, mode: HistoryMode): void {
    if (options.ephemeral) {
      const baseline = store.getState().previewBaseline;
      if (baseline) {
        const entities = { ...baseline.entities };
        let changed = false;
        for (const command of intent.commands) {
          if (
            command.op !== 'invoke' ||
            command.command !== 'entity.create' ||
            !command.args ||
            typeof command.args !== 'object'
          )
            continue;
          const args = command.args as Record<string, unknown>;
          if (
            typeof args.entityId !== 'string' ||
            typeof args.prefab !== 'string' ||
            typeof args.parent !== 'string' ||
            !args.props ||
            typeof args.props !== 'object' ||
            Array.isArray(args.props) ||
            entities[args.entityId]
          )
            continue;
          entities[args.entityId] = {
            id: args.entityId,
            prefab: args.prefab,
            level: args.parent,
            origin: 'creator',
            props: structuredClone(args.props as Record<string, unknown>),
          };
          changed = true;
        }
        if (changed) store.setState({ previewBaseline: { ...baseline, entities } });
      }
    }
    if (mode.kind === 'normal') {
      history = [...history, { ...intent, strictBuildId: store.getState().buildId }];
      redoHistory = [];
    } else if (mode.kind === 'undo') {
      history = history.slice(0, -1);
      redoHistory = [...redoHistory, mode.entry];
    } else {
      redoHistory = redoHistory.slice(0, -1);
      history = [...history, { ...intent, strictBuildId: store.getState().buildId }];
    }
    store.setState({ canUndo: history.length > 0, canRedo: redoHistory.length > 0 });
  }

  async function becomeReadOnly(holder?: string, unconfirmed = false, rejected?: EditorIntent): Promise<void> {
    if (!isActive()) return;
    history = [];
    redoHistory = [];
    pending = undefined;
    readOnlyRefreshed = false;
    retryLeaseRefresh = undefined;
    reviewRequired ||= unconfirmed;
    if (rejected) reviewIntents.push(rejected);
    const message = holder ? `Editing moved to ${holder}` : 'The edit lease was lost';
    store.setState({ saved: 'read-only', readOnly: true, canUndo: false, canRedo: false, error: message });
    try {
      const snapshot = options.liveEdit
        ? await withEditorDeadline((signal) => options.api.getSnapshot(signal))
        : await options.api.getSnapshot();
      if (!isActive()) return;
      if (options.liveEdit && snapshot.rev < store.getState().headRev)
        throw new Error('The design changed during refresh');
      if (reviewRequired) reviewBaseline = snapshot;
      store.setState({
        doc: snapshot.doc,
        headRev: snapshot.rev,
        buildId: snapshot.buildId,
        saved: 'read-only',
        readOnly: true,
        canUndo: false,
        canRedo: false,
        error: reviewRequired ? 'Some changes could not be confirmed. Reopen the editor to review them.' : message,
      });
      if (reviewRequired) previewWaiting();
      else options.applyDesign?.(snapshot.doc, [], snapshot.rev);
      readOnlyRefreshed = true;
    } catch {
      if (!isActive()) return;
      if (options.liveEdit) retryLeaseRefresh = () => becomeReadOnly(holder);
      store.setState({
        saved: 'read-only',
        readOnly: true,
        canUndo: false,
        canRedo: false,
        error: message,
      });
    }
  }

  function isActive(): boolean {
    return options.isActive?.() !== false;
  }

  return store;
}

async function postAssetTransaction(api: SessionApi, body: TransactionBody): Promise<TransactionPostResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      api.postTransaction(body, controller.signal),
      new Promise<TransactionPostResult>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve({ ok: false, kind: 'retryable', message: 'Request timed out' });
        }, 120_000);
      }),
    ]);
  } catch (error) {
    return { ok: false, kind: 'retryable', message: error instanceof Error ? error.message : 'network error' };
  } finally {
    clearTimeout(timer);
  }
}

function inverseIntent(intent: EditorIntent, doc: DesignDoc): EditorIntent {
  return {
    label: `Undo ${intent.label}`,
    commands: intent.inverseCommands ?? [],
    inverseCommands: intent.commands,
    strictBefore: intent.strictBefore ? doc : undefined,
    strictBuildId: intent.strictBuildId,
    patches: intent.inverse,
    inverse: intent.patches,
    doc: apply(doc, intent.inverse),
  };
}

function samePatches(left: readonly Patch[], right: readonly Patch[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
