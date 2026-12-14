import { randomBytes } from 'node:crypto';

import { AgentConversationSchema, type AgentConversation, type AgentConversationStart } from './agent-conversation.js';
import { ConfiguredModelRoutesSchema, type ConfiguredModelRoutes } from './configured-models.js';
import { AiurConfigError, AiurHttpError, AiurUnavailableError } from './errors.js';
import {
  CancelResultSchema,
  CapacityViewSchema,
  CommandScopeSchema,
  ControlResultSchema,
  DecisionMutationSchema,
  DecisionPageSchema,
  DecisionSchema,
  EventPageSchema,
  EventsTokenSchema,
  IssueEntrySchema,
  MessageResultSchema,
  SpendCapSchema,
  StateSchema,
  TicketProgressSchema,
  TicketUsageSchema,
  UsageAccountsSchema,
  parseContract,
  type CancelResult,
  type CapacityView,
  type AiurState,
  type Decision,
  type EventPage,
  type IssueEntry,
  type SpendCap,
  type TicketProgress,
  type TicketUsage,
  type UsageAccounts,
} from './schemas.js';
import { TicketDetailSchema, type TicketDetail } from './ticket-detail.js';
import {
  ExecutorThreadInfoSchema,
  ExecutorThreadMessageSchema,
  ExecutorThreadPageSchema,
  ExecutorThreadUploadSchema,
  type ExecutorThreadInfo,
  type ExecutorThreadMessage,
  type ExecutorThreadPage,
  type ExecutorThreadSend,
  type ExecutorThreadUpload,
} from './executor-thread.js';

export type AiurDaemon = {
  baseUrl: string;
  token: string;
  supervisorToken?: string;
};

type DecisionReasoning = {
  expected_version: number;
  idempotency_key: string;
  rationale: string;
  confidence?: number;
  alternatives_considered?: string[];
  reversibility_belief?: 'reversible' | 'partially_reversible' | 'irreversible';
};

export type DecisionQuery = {
  ticket?: string;
  kind?: string;
  blocking?: boolean;
  authority?: string;
  limit?: number;
  cursor?: string;
};

// An answer takes either one option or free text, and a review deck's answer carries both: the option it picks and the
// whole like/dislike map as JSON text in `custom_response`. aiur's decision record keeps the two beside each other
// (`option_id` and `custom_response` on one answer object), so a caller may send them together.
export type DecisionAnswer = DecisionReasoning &
  ({ option: string; response?: string } | { option?: never; response: string });

// A creator's own answer to a Command, sent as the creator rather than as the supervising agent: aiur refuses a
// supervisor answer to a decision only a human may take (403 on `decide`). One of `option` or `response` (aiur calls
// both together ambiguous); a review deck's like/dislike map is the `response`.
export type CreatorAnswer = {
  // The Command's ticket, which the short-lived grant is scoped to, and who the creator is in OGM.
  ticket: string;
  principal: string;
  expected_version: number;
  idempotency_key: string;
  rationale?: string;
} & ({ option: string; response?: never } | { option?: never; response: string });

// One Command media file as aiur serves it. `body` is the response stream; the caller must read or cancel it. The
// request's `signal` also aborts the body read, so a stalled transfer ends when it fires.
// A file sent with an operator message (aiur #8082): aiur writes it into the worker's workspace under `.aiur/inbox/`.
export type MessageAttachment = { name: string; mime_type: string; data: string };

export type DecisionMediaFile = { mime: string; body: ReadableStream<Uint8Array> };

export interface AiurClient {
  readonly baseUrl: string;
  startAgentConversation(request: AgentConversationStart, signal?: AbortSignal): Promise<AgentConversation>;
  configuredModelRoutes(signal?: AbortSignal): Promise<ConfiguredModelRoutes>;
  state(signal?: AbortSignal): Promise<AiurState>;
  refresh(signal?: AbortSignal): Promise<void>;
  issue(id: string): Promise<IssueEntry>;
  usage(id: string): Promise<TicketUsage>;
  progress(id: string, limit?: number, signal?: AbortSignal): Promise<TicketProgress>;
  setSpendCap(id: string, usd: string, signal?: AbortSignal): Promise<SpendCap>;
  cancel(id: string): Promise<CancelResult>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  message(
    id: string,
    text: string,
    messageId?: string,
    signal?: AbortSignal,
    attachments?: MessageAttachment[],
  ): Promise<{ request_id: string; warning?: 'outcome_unknown' }>;
  nudgeTodo(ids: string[]): Promise<void>;
  enqueueTodo(ids: string[], signal?: AbortSignal): Promise<void>;
  rework(id: string, reason: string, key: string): Promise<void>;
  ticketTranscript(
    id: string,
    cursor?: string,
  ): Promise<{
    events: { body: string; turn_id: string | null; role?: string; timestamp?: string }[];
    nextCursor: string | null;
  }>;
  accounts(): Promise<UsageAccounts>;
  capacity(): Promise<CapacityView>;
  // `after` undefined reads at the head: aiur defaults the cursor to head_seq, so the page is empty and costs no replay.
  events(after: number | undefined, limit: number, patterns: string[]): Promise<EventPage>;
  eventsToken(): Promise<{ token: string; expires_in_seconds: number }>;
  decisions(query?: DecisionQuery, signal?: AbortSignal): Promise<Decision[]>;
  decision(id: string): Promise<Decision>;
  decide(id: string, answer: DecisionAnswer): Promise<Decision>;
  answerAsCreator(id: string, answer: CreatorAnswer): Promise<void>;
  decisionMedia(id: string, attachmentId: string, signal?: AbortSignal): Promise<DecisionMediaFile>;
  ticketDetail(id: string, signal?: AbortSignal): Promise<TicketDetail>;
  // One media file of a ticket's detail, by the signed URL the detail listed. Only that ticket's media route on this
  // daemon is fetched; any other URL is refused.
  ticketDetailMedia(id: string, url: string, signal?: AbortSignal): Promise<DecisionMediaFile>;
  executorThread(signal?: AbortSignal): Promise<ExecutorThreadInfo>;
  executorThreadMessages(after: number, limit: number, signal?: AbortSignal): Promise<ExecutorThreadPage>;
  // 409 `executor_unavailable` only when aiur cannot queue the message at all (read-only, no Executor delivery).
  sendExecutorThreadMessage(message: ExecutorThreadSend, signal?: AbortSignal): Promise<ExecutorThreadMessage>;
  uploadExecutorThreadFile(file: Blob, name: string, signal?: AbortSignal): Promise<ExecutorThreadUpload>;
  executorThreadAttachment(attachmentId: string, signal?: AbortSignal): Promise<DecisionMediaFile>;
  healthz(): Promise<boolean>;
}

export type BuildOrderScope = { kind: 'feature' | 'epic'; key: string };

// Kept separately until a host route can resolve a game's authoritative Aiur scope.
export interface AiurBuildOrderClient {
  buildOrderFeatures(signal?: AbortSignal): Promise<string[]>;
  scopedBuildOrder(principal: string, scope: BuildOrderScope, signal?: AbortSignal): Promise<unknown>;
}

export type AiurClientOptions = {
  messageRetryDelayMs?: number;
};

type RequestOptions = {
  body?: unknown;
  // A multipart body, sent as is; `body` must be unset.
  form?: FormData;
  write?: boolean;
  supervisor?: boolean;
  // A Command scope grant to send instead of the daemon's own tokens.
  bearer?: string;
  allowStatuses?: number[];
  signal?: AbortSignal;
  // Leave a successful response's body unread so the caller can stream it.
  raw?: boolean;
};

const ISSUE_ID = /^[1-9][0-9]{0,18}$/;
const USD = /^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,6})?$/;

function controlRequestId(): string {
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createAiurClient(
  daemon: AiurDaemon,
  fetchImpl: typeof fetch = globalThis.fetch,
  options: AiurClientOptions = {},
): AiurClient & AiurBuildOrderClient {
  const baseUrl = daemon.baseUrl.replace(/\/$/, '');
  const retryDelay = options.messageRetryDelayMs ?? 1000;

  async function fetchResponse(
    method: string,
    path: string,
    request: RequestOptions = {},
  ): Promise<{ response: Response; body: unknown }> {
    const token = request.bearer ?? (request.supervisor ? daemon.supervisorToken : daemon.token);
    if (!token) throw new AiurConfigError('A supervisor token is required for Decision API calls');

    const headers = new Headers({ authorization: `Bearer ${token}`, accept: 'application/json' });
    if (request.body !== undefined) headers.set('content-type', 'application/json');
    if (request.write) {
      headers.set('origin', baseUrl);
      headers.set('x-aiur-request', '1');
    }

    let response: Response;
    let body: unknown;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        body: request.form ?? (request.body === undefined ? undefined : JSON.stringify(request.body)),
        signal: request.signal,
      });
      body = request.raw && response.ok ? undefined : await responseBody(response);
    } catch (cause) {
      throw new AiurUnavailableError(baseUrl, cause);
    }

    if (!response.ok && !request.allowStatuses?.includes(response.status)) {
      throw httpError(response.status, body, baseUrl);
    }
    return { response, body };
  }

  async function writeWithoutResult(path: string): Promise<void> {
    await fetchResponse('POST', path, { write: true });
  }

  async function sendMessage(
    id: string,
    text: string,
    messageId?: string,
    signal?: AbortSignal,
    attachments?: MessageAttachment[],
    retry = false,
  ): Promise<{ request_id: string; warning?: 'outcome_unknown' }> {
    const body = {
      text,
      ...(messageId ? { message_id: messageId } : {}),
      ...(attachments?.length ? { attachments } : {}),
    };
    const result = await fetchResponse('POST', `/api/v1/${encodeURIComponent(id)}/messages`, {
      body,
      write: true,
      signal,
    });
    const parsed = MessageResultSchema.parse(result.body);
    if (parsed.outcome === 'unknown' && messageId && !retry) {
      await sleep(retryDelay);
      return sendMessage(id, text, messageId, signal, attachments, true);
    }
    return {
      request_id: parsed.request_id ?? '',
      ...(parsed.outcome === 'unknown' ? { warning: 'outcome_unknown' as const } : {}),
    };
  }

  return {
    baseUrl,
    async refresh(signal = AbortSignal.timeout(15000)) {
      await fetchResponse('POST', '/api/v1/refresh', { write: true, signal });
    },
    async startAgentConversation(request, signal) {
      const { text, owner, client_request_id, path, skills, complexity, title } = request;
      const { body } = await fetchResponse('POST', '/api/v1/agent-conversations', {
        body: { text, owner, client_request_id, path, skills, complexity, title },
        write: true,
        signal,
      });
      return parseContract(AgentConversationSchema, body);
    },
    async configuredModelRoutes(signal) {
      const { body } = await fetchResponse('GET', '/api/v1/models', { signal: signal ?? AbortSignal.timeout(15_000) });
      return parseContract(ConfiguredModelRoutesSchema, body);
    },
    async buildOrderFeatures(signal) {
      const { body } = await fetchResponse('POST', '/api/v1/control', {
        body: {
          contract: 'aiur.control.call',
          contract_version: 1,
          expression: 'Aiur.AgentControlCLI.feature(op: :show, json: true)',
          max_scope: 'read',
        },
        write: true,
        signal,
      });
      const result = parseContract(ControlResultSchema, body);
      if (typeof result.output !== 'string') throw new Error('aiur_feature_registry_invalid');
      const line = result.output.split('\n').find((value) => value.trimStart().startsWith('{'));
      const listing: unknown = JSON.parse(line ?? 'null');
      if (!listing || typeof listing !== 'object' || !('features' in listing) || !Array.isArray(listing.features))
        throw new Error('aiur_feature_registry_invalid');
      const keys: string[] = [];
      for (const feature of listing.features) {
        if (
          !feature ||
          typeof feature !== 'object' ||
          !('key' in feature) ||
          typeof feature.key !== 'string' ||
          !/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(feature.key)
        )
          throw new Error('aiur_feature_registry_invalid');
        keys.push(feature.key);
      }
      return keys;
    },
    async scopedBuildOrder(principal, scope, signal) {
      const { body: grant } = await fetchResponse('POST', '/api/v1/build-order/scope', {
        body: { principal, build_order: scope, expires_in: 60 },
        supervisor: true,
        write: true,
        signal,
      });
      const { token } = CommandScopeSchema.parse(grant);
      const { body } = await fetchResponse('GET', '/api/v1/build-order/embed', { bearer: token, signal });
      if (
        !body ||
        typeof body !== 'object' ||
        !('contract' in body) ||
        body.contract !== 'aiur.build_order' ||
        !('contract_version' in body) ||
        body.contract_version !== 1
      )
        throw new Error('aiur_build_order_invalid');
      return body;
    },
    async state(signal) {
      const { body } = await fetchResponse('GET', '/api/v1/state', { signal });
      return parseContract(StateSchema, body);
    },
    async issue(id) {
      const { body } = await fetchResponse('GET', `/api/v1/${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(15000),
      });
      return parseContract(IssueEntrySchema, body);
    },
    async usage(id) {
      const { body } = await fetchResponse('GET', `/api/v1/${encodeURIComponent(id)}/usage`);
      return parseContract(TicketUsageSchema, body);
    },
    async progress(id, limit, signal) {
      const query = limit === undefined ? '' : `?limit=${encodeURIComponent(String(limit))}`;
      const { body } = await fetchResponse('GET', `/api/v1/${encodeURIComponent(id)}/progress${query}`, { signal });
      return parseContract(TicketProgressSchema, body);
    },
    async setSpendCap(id, usd, signal) {
      if (!USD.test(usd) || Number(usd) <= 0)
        throw new TypeError('USD amount must be a positive decimal string with at most 6 fraction digits');
      const { body } = await fetchResponse('PUT', `/api/v1/${encodeURIComponent(id)}/spend-cap`, {
        body: { amount: usd, currency: 'USD' },
        write: true,
        signal,
      });
      return parseContract(SpendCapSchema, body);
    },
    async cancel(id) {
      const { body, response } = await fetchResponse('POST', `/api/v1/${encodeURIComponent(id)}/cancel`, {
        write: true,
        allowStatuses: [409],
      });
      const parsed = CancelResultSchema.safeParse(body);
      if (parsed.success) return parsed.data;
      if (!response.ok) throw httpError(response.status, body, baseUrl);
      return CancelResultSchema.parse(body);
    },
    pause: (id) => writeWithoutResult(`/api/v1/${encodeURIComponent(id)}/pause`),
    resume: (id) => writeWithoutResult(`/api/v1/${encodeURIComponent(id)}/resume`),
    message: (id, text, messageId, signal, attachments) => sendMessage(id, text, messageId, signal, attachments),
    async rework(id, reason, key) {
      if (!ISSUE_ID.test(id) || !reason.trim() || !key.trim()) throw new TypeError('Invalid rework request');
      const encoded = Buffer.from(reason).toString('base64');
      const encodedKey = Buffer.from(key).toString('base64');
      const expression = `Aiur.AgentControlCLI.rework(${JSON.stringify(id)}, Base.decode64!("${encoded}"), key: Base.decode64!("${encodedKey}"))`;
      const call = (command: 'rework' | 'status', callExpression: string) =>
        fetchResponse('POST', '/api/v1/control', {
          write: true,
          signal: AbortSignal.timeout(45000),
          allowStatuses: command === 'rework' ? [422] : [],
          body: {
            contract: 'aiur.control.call',
            contract_version: 2,
            request_id: controlRequestId(),
            expression: callExpression,
            command,
            max_scope: command === 'rework' ? 'write' : 'read',
            timeout_ms: 30000,
          },
        });
      let result = await call('rework', expression);
      const refusal = result.body as { error?: { code?: unknown; reason?: unknown; detail?: unknown } } | null;
      if (
        result.response.status === 422 &&
        refusal?.error?.code === 'call_refused' &&
        refusal.error.reason === 'unknown_on_build' &&
        refusal.error.detail === 'Base'
      ) {
        // A cold Aiur build can reject the Base atom before loading its literal parser. This refusal happens before
        // execution, so a read-only control call can load the parser and the same keyed rework can be retried safely.
        await call('status', 'Aiur.AgentControlCLI.status()');
        result = await call('rework', expression);
      }
      if (!result.response.ok) throw httpError(result.response.status, result.body, baseUrl);
      const { body } = result;
      const parsed = parseContract(ControlResultSchema, body);
      if (typeof parsed.output !== 'string' || !/__AIUR_CONTROL_EXIT__:0(?:\s|$)/u.test(parsed.output))
        throw new Error('aiur_rework_unconfirmed');
    },
    async ticketTranscript(id, cursor) {
      if (!ISSUE_ID.test(id)) throw new TypeError('Invalid issue identifier');
      const query = new URLSearchParams({ limit: '50', ...(cursor === undefined ? {} : { cursor: String(cursor) }) });
      const { body } = await fetchResponse('GET', `/api/v1/${encodeURIComponent(id)}/events?${query.toString()}`, {
        signal: AbortSignal.timeout(15000),
      });
      if (
        !body ||
        typeof body !== 'object' ||
        !('events' in body) ||
        !Array.isArray(body.events) ||
        !('pagination' in body) ||
        !body.pagination ||
        typeof body.pagination !== 'object' ||
        !('next_cursor' in body.pagination)
      )
        throw new Error('aiur_transcript_invalid');
      const next = body.pagination.next_cursor;
      if (next !== null && (typeof next !== 'string' || !/^[0-9]+$/u.test(next)))
        throw new Error('aiur_transcript_invalid');
      return {
        events: body.events.flatMap((event: unknown) => {
          if (!event || typeof event !== 'object') throw new Error('aiur_transcript_invalid');
          if ('type' in event && event.type === 'diff') return [];
          if (!('body' in event) || typeof event.body !== 'string') throw new Error('aiur_transcript_invalid');
          return [
            {
              body: event.body,
              turn_id: 'turn_id' in event && typeof event.turn_id === 'string' ? event.turn_id : null,
              ...('role' in event && typeof event.role === 'string' ? { role: event.role } : {}),
              ...('timestamp' in event && typeof event.timestamp === 'string' ? { timestamp: event.timestamp } : {}),
            },
          ];
        }),
        nextCursor: next,
      };
    },
    async nudgeTodo(ids) {
      if (ids.length === 0 || ids.some((id) => !ISSUE_ID.test(id)))
        throw new TypeError('Invalid issue identifier in todo list');
      const expression = `Aiur.AgentControlCLI.todo([${ids.map((id) => JSON.stringify(id)).join(',')}], only: true)`;
      const { body } = await fetchResponse('POST', '/api/v1/control', {
        body: {
          contract: 'aiur.control.call',
          contract_version: 1,
          expression,
          max_scope: 'write',
        },
        write: true,
      });
      const result = parseContract(ControlResultSchema, body);
      if (typeof result.output === 'string' && /__AIUR_CONTROL_EXIT__:(?!0(?:\s|$))/.test(result.output))
        throw new Error('aiur_todo_failed');
    },
    async enqueueTodo(ids, signal) {
      if (ids.length === 0 || ids.some((id) => !ISSUE_ID.test(id)))
        throw new TypeError('Invalid issue identifier in todo list');
      const expression = `Aiur.AgentControlCLI.todo([${ids.map((id) => JSON.stringify(id)).join(',')}], only: false, emit_exit_marker: true)`;
      const { body } = await fetchResponse('POST', '/api/v1/control', {
        body: { contract: 'aiur.control.call', contract_version: 1, expression, max_scope: 'write' },
        write: true,
        signal: signal ?? AbortSignal.timeout(15000),
      });
      const result = parseContract(ControlResultSchema, body);
      if (typeof result.output !== 'string' || !/(?:^|\n)__AIUR_CONTROL_EXIT__:0\s*$/u.test(result.output))
        throw new Error('aiur_todo_unconfirmed');
    },
    async accounts() {
      const { body } = await fetchResponse('GET', '/api/v1/usage/accounts');
      return parseContract(UsageAccountsSchema, body);
    },
    async capacity() {
      const { body } = await fetchResponse('GET', '/api/v1/capacity');
      return parseContract(CapacityViewSchema, body);
    },
    async events(after, limit, patterns) {
      const query = new URLSearchParams({
        ...(after === undefined ? {} : { after: String(after) }),
        limit: String(limit),
        topics: patterns.join(','),
      });
      const { body } = await fetchResponse('GET', `/api/v1/events?${query.toString()}`);
      return EventPageSchema.parse(body);
    },
    async eventsToken() {
      const { body } = await fetchResponse('POST', '/api/v1/events/token', { write: true });
      return EventsTokenSchema.parse(body);
    },
    async decisions(query = {}, signal) {
      const params = new URLSearchParams();
      if (query.ticket !== undefined) params.set('ticket', query.ticket);
      if (query.kind !== undefined) params.set('kind', query.kind);
      if (query.blocking !== undefined) params.set('blocking', String(query.blocking));
      if (query.authority !== undefined) params.set('authority', query.authority);
      if (query.limit !== undefined) params.set('limit', String(query.limit));
      if (query.cursor !== undefined) params.set('cursor', query.cursor);
      const suffix = params.size === 0 ? '' : `?${params.toString()}`;
      const { body } = await fetchResponse('GET', `/api/v1/decisions${suffix}`, {
        supervisor: true,
        write: true,
        signal,
      });
      return DecisionPageSchema.parse(body).decisions;
    },
    async decision(id) {
      const { body } = await fetchResponse('GET', `/api/v1/decisions/${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(15000),
        supervisor: true,
        write: true,
      });
      return DecisionSchema.parse(body);
    },
    async decide(id, answer) {
      const { option, response, ...reasoning } = answer;
      const { body } = await fetchResponse('POST', `/api/v1/decisions/${encodeURIComponent(id)}/decide`, {
        body: {
          ...reasoning,
          ...(option === undefined ? {} : { option_id: option }),
          ...(response === undefined ? {} : { custom_response: response }),
        },
        write: true,
        supervisor: true,
      });
      return DecisionMutationSchema.parse(body).decision;
    },
    // The creator answers through aiur's Commands host API: the supervisor credential mints a one-minute grant for the
    // Command's ticket, and the answer goes out under that grant, so aiur records it as the creator's own.
    async answerAsCreator(id, { ticket, principal, option, response, ...answer }) {
      const signal = AbortSignal.timeout(15000);
      const { body } = await fetchResponse('POST', '/api/v1/commands/scope', {
        body: { principal, tickets: [ticket], expires_in: 60 },
        signal,
        write: true,
        supervisor: true,
      });
      const { token } = CommandScopeSchema.parse(body);
      await fetchResponse('POST', `/api/v1/commands/${encodeURIComponent(id)}/answer`, {
        body: {
          ...answer,
          ...(option === undefined ? {} : { option_id: option }),
          ...(response === undefined ? {} : { custom_response: response }),
        },
        write: true,
        bearer: token,
        signal,
      });
    },
    async decisionMedia(id, attachmentId, signal) {
      const { response } = await fetchResponse(
        'GET',
        `/api/v1/decisions/${encodeURIComponent(id)}/media/${encodeURIComponent(attachmentId)}`,
        { supervisor: true, write: true, raw: true, signal },
      );
      if (response.body === null) throw new AiurUnavailableError(baseUrl, new Error('empty media response'));
      return { mime: response.headers.get('content-type') ?? 'application/octet-stream', body: response.body };
    },
    async ticketDetail(id, signal) {
      const { body } = await fetchResponse('GET', `/api/v1/tickets/${encodeURIComponent(id)}/detail`, { signal });
      return parseContract(TicketDetailSchema, body);
    },
    async ticketDetailMedia(id, url, signal) {
      const route = `/api/v1/tickets/${encodeURIComponent(id)}/media/`;
      const path = url.startsWith(baseUrl) ? url.slice(baseUrl.length) : url;
      if (!path.startsWith(route) || !/^[\w-]+(?:\?[^#]*)?$/u.test(path.slice(route.length)))
        throw new AiurConfigError('ticket media URL is not this ticket on this daemon');
      const { response } = await fetchResponse('GET', path, { raw: true, signal });
      if (response.body === null) throw new AiurUnavailableError(baseUrl, new Error('empty media response'));
      return { mime: response.headers.get('content-type') ?? 'application/octet-stream', body: response.body };
    },
    async executorThread(signal) {
      const { body } = await fetchResponse('GET', '/api/v1/executor/thread', { signal });
      return parseContract(ExecutorThreadInfoSchema, body);
    },
    async executorThreadMessages(after, limit, signal) {
      const query = new URLSearchParams({ after: String(after), limit: String(limit) });
      const { body } = await fetchResponse('GET', `/api/v1/executor/thread/messages?${query.toString()}`, { signal });
      return parseContract(ExecutorThreadPageSchema, body);
    },
    async sendExecutorThreadMessage(message, signal) {
      const { body } = await fetchResponse('POST', '/api/v1/executor/thread/messages', {
        body: message,
        write: true,
        signal,
      });
      return parseContract(ExecutorThreadMessageSchema, (body as { message?: unknown } | undefined)?.message);
    },
    async uploadExecutorThreadFile(file, name, signal) {
      const form = new FormData();
      form.set('file', file, name);
      const { body } = await fetchResponse('POST', '/api/v1/executor/thread/uploads', { form, write: true, signal });
      return parseContract(ExecutorThreadUploadSchema, body);
    },
    async executorThreadAttachment(attachmentId, signal) {
      const { response } = await fetchResponse(
        'GET',
        `/api/v1/executor/thread/attachments/${encodeURIComponent(attachmentId)}`,
        { raw: true, signal },
      );
      if (response.body === null) throw new AiurUnavailableError(baseUrl, new Error('empty media response'));
      return { mime: response.headers.get('content-type') ?? 'application/octet-stream', body: response.body };
    },
    async healthz() {
      try {
        const response = await fetchImpl(`${baseUrl}/healthz`);
        return response.ok;
      } catch (cause) {
        throw new AiurUnavailableError(baseUrl, cause);
      }
    },
  };
}

async function responseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined;
  const text = await response.text();
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function httpError(status: number, body: unknown, daemon: string): AiurHttpError {
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const rawError = record.error;
  const error = typeof rawError === 'object' && rawError !== null ? (rawError as Record<string, unknown>) : {};
  const code = typeof error.code === 'string' ? error.code : typeof rawError === 'string' ? rawError : `http_${status}`;
  const message = typeof error.message === 'string' ? error.message : `Aiur request failed with HTTP ${status}`;
  return new AiurHttpError(status, code, message, daemon);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
