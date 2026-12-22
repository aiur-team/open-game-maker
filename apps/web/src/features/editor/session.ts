import type { DesignDoc, EditorCommand, Patch, Transaction } from '@ogm/contracts/browser';
import { apply, canonical } from '@ogm/design-log/browser';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { pushToast } from '../../lib/notify/slice';
import { replayChecked, selectsCatalogueAsset } from './asset-selection';
import type { DesignRefused } from './frame-designs';
import { previewInstanceReset } from './preview-instance-reset';
import { takeBackRefused } from './refused-edits';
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
  ): Promise<{ transaction: Transaction; doc: DesignDoc; inverseCommands: EditorCommand[] }>;
};

export type EditorSessionOptions = {
  sessionId: string;
  leaseToken: number;
  snapshot: DesignSnapshot;
  ephemeral?: boolean;
  isActive?(): boolean;
  api: SessionApi;
  applyDesign?(doc: DesignDoc, patches: readonly Patch[], rev: number, refused?: DesignRefused): void;
  retryDelayMs?: number;
  maxTransportRetries?: number;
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
  const sleep =
    options.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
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
    submit: (intent) => {
      cueIntent(intent);
      return enqueue(async () => {
        if (get().readOnly) return;
        let current: EditorIntent;
        try {
          current = intent.beforeDoc === get().doc ? intent : replayChecked(intent, get().doc);
        } catch {
          if (selectsCatalogueAsset(intent.commands, intent.patches, intent.beforeDoc, intent.doc)) {
            fenceAsset('Could not save this asset. Reload and try again.');
            return;
          }
          const message = 'Could not apply this change. Please try again.';
          set({ error: message });
          options.applyDesign?.(get().doc, [], get().headRev);
          pushToast(message);
          return;
        }
        await persist(current, { kind: 'normal' });
      });
    },
    commitStroke: (intents, label) => {
      cueIntent({ commands: intents.flatMap((intent) => intent.commands) });
      return enqueue(async () => {
        if (get().readOnly) return;
        let stroke: EditorIntent;
        try {
          const combined = coalesceIntents(intents, label);
          stroke = combined.beforeDoc === get().doc ? combined : replayChecked(combined, get().doc);
        } catch {
          if (
            intents.some((intent) =>
              selectsCatalogueAsset(intent.commands, intent.patches, intent.beforeDoc, intent.doc),
            )
          ) {
            fenceAsset('Could not save this asset. Reload and try again.');
            return;
          }
          const message = 'Could not apply this change. Please try again.';
          set({ error: message });
          options.applyDesign?.(get().doc, [], get().headRev);
          pushToast(message);
          return;
        }
        await persist(stroke, { kind: 'normal' });
      });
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
        if (before.saved !== 'saved' || !options.api.resetInstances) return;
        set({ saved: 'saving', error: undefined });
        try {
          const result = await options.api.resetInstances({
            ...input,
            baseRev: before.headRev,
            leaseToken: options.leaseToken,
            sessionId: options.sessionId,
          });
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
          options.applyDesign?.(result.doc, result.transaction.patches, result.transaction.rev, takeBack(intent, true));
        } catch (error) {
          if (error instanceof ApiError && error.status === 423) {
            await becomeReadOnly();
            return;
          }
          try {
            const snapshot = await options.api.getSnapshot();
            history = [];
            redoHistory = [];
            set({
              doc: snapshot.doc,
              headRev: snapshot.rev,
              buildId: snapshot.buildId,
              saved: 'saved',
              canUndo: false,
              canRedo: false,
              error: error instanceof Error ? error.message : 'Could not revert instances.',
            });
            options.applyDesign?.(snapshot.doc, [], snapshot.rev);
          } catch {
            set({ saved: 'not-saved', error: 'Could not refresh the design after reverting instances.' });
          }
        }
      }),
    undo: () => {
      if (get().canUndo && !get().readOnly) options.sound?.('undo');
      return enqueue(async () => {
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
        const entry = redoHistory.at(-1);
        if (entry === undefined || get().readOnly) return;
        try {
          if (entry.strictBuildId !== undefined && get().buildId !== entry.strictBuildId)
            throw new Error('The build changed. Review it before redoing.');
          await persist(replayChecked(entry, get().doc), { kind: 'redo', entry });
        } catch (error) {
          if (selectsCatalogueAsset(entry.commands, entry.patches, entry.beforeDoc, entry.doc)) {
            fenceAsset('Could not save this asset. Reload and try again.');
            return;
          }
          set({ saved: 'not-saved', error: error instanceof Error ? error.message : 'Could not redo.' });
        }
      });
    },
    receive: (transaction) => {
      const state = get();
      if (transaction.rev <= state.headRev) return;
      if (transaction.rev !== state.headRev + 1) {
        set({ saved: 'not-saved', error: 'Design updates arrived out of order' });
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
    loseLease: async (holder) => becomeReadOnly(holder),
    setSelection: (ids) => set({ selection: [...ids] }),
    setTool: (tool) => set({ tool }),
  }));
  const takeBack = takeBackRefused({
    store,
    enqueue,
    lastStep: () => history.at(-1),
    drop: async (step) => {
      await persist(inverseIntent(step, store.getState().doc), { kind: 'undo', entry: step });
      redoHistory = [];
      store.setState({ canRedo: false });
    },
  });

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

  async function persist(initialIntent: EditorIntent, mode: HistoryMode): Promise<void> {
    if (!isActive() || store.getState().readOnly) return;
    let intent = initialIntent;
    let beforeDoc = store.getState().doc;
    let baseRev = store.getState().headRev;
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
      const result = selectsAsset
        ? await postAssetTransaction(options.api, body)
        : await options.api.postTransaction(body);
      if (!isActive() || store.getState().readOnly) return;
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
        options.applyDesign?.(store.getState().doc, [], result.rev, takeBack(intent, true));
        return;
      }
      if (result.kind === 'conflict' && !conflictRetried) {
        conflictRetried = true;
        let snapshot: DesignSnapshot;
        try {
          snapshot = selectsAsset
            ? await withDeadline(new AbortController().signal, (signal) => options.api.getSnapshot(signal))
            : await options.api.getSnapshot();
        } catch (error) {
          if (!isActive() || store.getState().readOnly) return;
          if (selectsAsset) {
            fenceAsset('Could not save this asset. Reload and try again.');
            return;
          }
          pending = undefined;
          store.setState({
            saved: 'not-saved',
            error: error instanceof Error ? error.message : 'Could not refresh the design',
          });
          return;
        }
        if (!isActive() || store.getState().readOnly) return;
        if (selectsAsset && snapshot.rev < Math.max(result.headRev, store.getState().headRev)) {
          fenceAsset('Could not save this asset. Reload and try again.');
          return;
        }
        const recoveredAsset = selectsAsset
          ? { assetRecoveryGeneration: store.getState().assetRecoveryGeneration + 1 }
          : {};
        // A transport failure may mean the previous POST committed even though its reply was lost.
        // Replaying it after a conflict would invent a new inverse and make undo restore the wrong state.
        const unsure = 'The previous change could not be confirmed. Review the current design before editing again.';
        if (transportRetries > 0 || mode.kind !== 'normal') {
          pending = undefined;
          history = [];
          redoHistory = [];
          store.setState({
            doc: snapshot.doc,
            headRev: snapshot.rev,
            buildId: snapshot.buildId,
            saved: options.ephemeral ? 'not-saved' : 'saved',
            canUndo: false,
            canRedo: false,
            ...recoveredAsset,
            error: transportRetries > 0 ? unsure : 'The design changed. Review it before retrying undo or redo.',
          });
          options.applyDesign?.(snapshot.doc, [], snapshot.rev);
          return;
        }
        if (initialIntent.strictBefore || (initialIntent.baseValues && snapshot.buildId !== context.baseBuildId)) {
          pending = undefined;
          store.setState({
            doc: snapshot.doc,
            headRev: snapshot.rev,
            buildId: snapshot.buildId,
            saved: 'not-saved',
            ...recoveredAsset,
            error: 'The build changed. Review the new defaults and try again.',
          });
          options.applyDesign?.(snapshot.doc, [], snapshot.rev);
          return;
        }
        try {
          intent = replayChecked(initialIntent, snapshot.doc);
        } catch (error) {
          if (!selectsAsset) throw error;
          fenceAsset('Could not save this asset. Reload and try again.');
          return;
        }
        pending = intent;
        beforeDoc = snapshot.doc;
        baseRev = snapshot.rev;
        store.setState({ doc: intent.doc, headRev: snapshot.rev, buildId: snapshot.buildId, saved: 'saving' });
        options.applyDesign?.(intent.doc, intent.patches, snapshot.rev, takeBack(intent));
        continue;
      }
      if (result.kind === 'conflict' && selectsAsset) {
        fenceAsset('Could not save this asset. Reload and try again.');
        return;
      }
      if (result.kind === 'lease-lost') {
        pending = undefined;
        await becomeReadOnly(result.holder);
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
            store.setState({
              saved: 'not-saved',
              readOnly: true,
              canUndo: false,
              canRedo: false,
              error: 'Could not save this asset. Reload and try again.',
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
        fenceAsset(
          uncertain
            ? 'Could not confirm this asset was saved. Reload and try again.'
            : 'Could not save this asset. Reload and try again.',
        );
        return;
      }
      if (result.kind === 'retryable' && transportRetries < (options.maxTransportRetries ?? 2)) {
        transportRetries += 1;
        store.setState({ saved: 'retrying', error: result.message });
        await sleep(options.retryDelayMs ?? 500 * 2 ** (transportRetries - 1));
        if (store.getState().readOnly) return;
        continue;
      }
      pending = undefined;
      const message =
        result.kind === 'invalid' ? result.reason : result.kind === 'failure' ? result.message : 'Conflict';
      store.setState({ saved: 'not-saved', error: message });
      return;
    }
  }

  function fenceAsset(message: string): void {
    pending = undefined;
    history = [];
    redoHistory = [];
    queueGeneration += 1;
    store.setState({ saved: 'not-saved', readOnly: true, canUndo: false, canRedo: false, error: message });
    pushToast(message);
  }

  function applyOptimistic(intent: EditorIntent): void {
    store.setState({ doc: intent.doc, saved: 'saving', error: undefined });
    options.applyDesign?.(intent.doc, intent.patches, store.getState().headRev, takeBack(intent));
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

  async function becomeReadOnly(holder?: string): Promise<void> {
    if (!isActive()) return;
    history = [];
    redoHistory = [];
    pending = undefined;
    const message = holder ? `Editing moved to ${holder}` : 'The edit lease was lost';
    store.setState({ saved: 'read-only', readOnly: true, canUndo: false, canRedo: false, error: message });
    try {
      const snapshot = await options.api.getSnapshot();
      if (!isActive()) return;
      store.setState({
        doc: snapshot.doc,
        headRev: snapshot.rev,
        buildId: snapshot.buildId,
        saved: 'read-only',
        readOnly: true,
        canUndo: false,
        canRedo: false,
        error: message,
      });
      options.applyDesign?.(snapshot.doc, [], snapshot.rev);
    } catch {
      if (!isActive()) return;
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
