import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { AiurConfigError, AiurHttpError, AiurUnavailableError, createAiurClient } from '../src/index.js';

const daemon = {
  baseUrl: 'http://127.0.0.1:4000',
  token: 'client-secret',
  supervisorToken: 'supervisor-secret',
};

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const decision = {
  decision_id: 'decision-1',
  version: 2,
  ticket: { identifier: '142' },
  kind: 'architecture',
  authority: 'supervisor_allowed',
  blocking: true,
  reversibility: 'reversible',
  question: 'Ship?',
  options: [{ id: 'approve', label: 'Approve' }],
  created_at: '2026-10-31T18:00:00Z',
  decision_status: 'pending',
};

describe('createAiurClient', () => {
  it('reads the daemon worker snapshot', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(fixture('state')));
    const client = createAiurClient(daemon, fetchImpl);
    await expect(client.state()).resolves.toEqual(fixture('state'));
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://127.0.0.1:4000/api/v1/state');
  });
  it('wakes the daemon poll without requesting a ticket transition', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ requested: true }, 202));
    const signal = new AbortController().signal;

    await createAiurClient(daemon, fetchImpl).refresh(signal);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:4000/api/v1/refresh');
    expect(init).toMatchObject({ method: 'POST', signal });
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get('x-aiur-request')).toBe('1');
  });
  it('forwards cancellation signals for worker state and progress reads', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(fixture('state')))
      .mockResolvedValueOnce(jsonResponse(fixture('progress')));
    const client = createAiurClient(daemon, fetchImpl);
    const signal = new AbortController().signal;
    await client.state(signal);
    await client.progress('142', undefined, signal);
    expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBe(signal);
    expect(fetchImpl.mock.calls[1]?.[1]?.signal).toBe(signal);
  });
  it('reads aiur.capacity with the client token and validates its versioned contract', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(fixture('capacity')));
    const view = await createAiurClient(daemon, fetchImpl).capacity();
    expect(view.energy.level).toBe(0.62);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://127.0.0.1:4000/api/v1/capacity');
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('authorization')).toBe('Bearer client-secret');
  });
  it('sends the spend-cap write with the required method, path, headers, and body', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        contract: 'aiur.ticket_spend_cap',
        contract_version: 1,
        schema_version: 1,
        job_id: '142',
        ticket: { owner: 'its-everdred', repository: 'game', identifier: '142' },
        currency: 'USD',
        cap_amount: '12.50',
        spent_amount: '0',
        remaining_amount: '12.50',
        state: 'active',
        end_state: null,
        coverage: {},
        authority: {},
        configured_at: '2026-10-31T18:00:00Z',
        reached_at: null,
        effects: {},
      }),
    );
    const client = createAiurClient(daemon, fetchImpl);

    await client.setSpendCap('142', '12.50');

    const [url, init] = fetchImpl.mock.calls[0]!;
    const headers = new Headers(init?.headers);
    expect(url).toBe('http://127.0.0.1:4000/api/v1/142/spend-cap');
    expect(init?.method).toBe('PUT');
    expect(headers.get('authorization')).toBe('Bearer client-secret');
    expect(headers.get('origin')).toBe(daemon.baseUrl);
    expect(headers.get('x-aiur-request')).toBe('1');
    expect(JSON.parse(String(init?.body))).toEqual({ amount: '12.50', currency: 'USD' });
  });

  it('returns a 409 cancellation body instead of throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(fixture('cancel-409'), 409));

    await expect(createAiurClient(daemon, fetchImpl).cancel('142')).resolves.toEqual(fixture('cancel-409'));
  });

  it('keeps non-process cancellation conflicts as typed HTTP errors', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse({ error: { code: 'agent_not_running', message: 'Agent is not currently running' } }, 409),
      );

    await expect(createAiurClient(daemon, fetchImpl).cancel('142')).rejects.toMatchObject({
      status: 409,
      code: 'agent_not_running',
    });
  });

  it('accepts a numeric request id from the aiur message response', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(fixture('message-numeric'), 202));
    await expect(createAiurClient(daemon, fetchImpl).message('627', 'hello')).resolves.toEqual({ request_id: '99' });
  });

  it('retries an outcome-unknown message once with the same message id', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ outcome: 'unknown', request_id: 'msg-1', retry_safe: true }, 202))
      .mockResolvedValueOnce(jsonResponse(fixture('message'), 202));
    const client = createAiurClient(daemon, fetchImpl, { messageRetryDelayMs: 0 });

    await expect(client.message('142', 'hello', 'stable-id')).resolves.toEqual({ request_id: 'msg-1' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { text: 'hello', message_id: 'stable-id' },
      { text: 'hello', message_id: 'stable-id' },
    ]);
  });

  it('does not retry an outcome-unknown message without an idempotency id', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ outcome: 'unknown', request_id: 'msg-1', retry_safe: false }, 202));

    await expect(createAiurClient(daemon, fetchImpl).message('142', 'hello')).resolves.toEqual({
      request_id: 'msg-1',
      warning: 'outcome_unknown',
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('passes a caller timeout signal to message requests', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(fixture('message'), 202));
    const signal = AbortSignal.timeout(1000);

    await createAiurClient(daemon, fetchImpl).message('142', 'hello', 'stable-id', signal);

    expect(fetchImpl.mock.calls[0]![1]?.signal).toBe(signal);
  });

  it('sends message attachments in the body aiur writes into the worker inbox', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(fixture('message'), 202));
    const image = { name: 'sky.webp', mime_type: 'image/webp', data: 'UklGRg==' };

    await createAiurClient(daemon, fetchImpl).message('142', 'look', 'stable-id', undefined, [image]);

    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body))).toEqual({
      text: 'look',
      message_id: 'stable-id',
      attachments: [image],
    });
  });

  it('sends rework to a cold daemon whose parser has not loaded Base', async () => {
    let warmed = false;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const { command } = JSON.parse(String(init?.body)) as { command: string };
      if (command === 'status') warmed = true;
      return command === 'rework' && !warmed
        ? jsonResponse({ error: { code: 'call_refused', reason: 'unknown_on_build', detail: 'Base' } }, 422)
        : jsonResponse({ ...(fixture('control') as Record<string, unknown>), output: '__AIUR_CONTROL_EXIT__:0' });
    });

    await expect(
      createAiurClient(daemon, fetchImpl).rework('42', 'QA note', 'review-round:qa'),
    ).resolves.toBeUndefined();
    const calls = fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(calls.map((call) => call.command)).toEqual(['rework', 'status', 'rework']);
    expect(calls[0].expression).toBe(calls[2].expression);
    expect(new Set(calls.map((call) => call.request_id)).size).toBe(3);
    const refused = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ error: { code: 'call_refused', reason: 'not_allowlisted' } }, 422));
    await expect(createAiurClient(daemon, refused).rework('42', 'QA note', 'key')).rejects.toMatchObject({
      status: 422,
      code: 'call_refused',
    });
    expect(refused).toHaveBeenCalledOnce();
  });

  it('sends stable rework keys and encodes the reason as data', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse({
        ...(fixture('control') as Record<string, unknown>),
        output: 'ticket is in agent:rework\n__AIUR_CONTROL_EXIT__:0',
      }),
    );
    const client = createAiurClient(daemon, fetchImpl);
    const reason = '<!-- gm-review-verdict:one -->\nNotes: "quoted" #{not_code()} \\';
    await client.rework('42', reason, 'review-round:one');
    await client.rework('42', reason, 'review-round:one');
    const first = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body));
    const second = JSON.parse(String(fetchImpl.mock.calls[1]![1]?.body));
    expect(first.request_id).not.toBe(second.request_id);
    expect(first.contract_version).toBe(2);
    expect(first.expression).toContain(Buffer.from(reason).toString('base64'));
    expect(first.expression).toContain(`key: Base.decode64!("${Buffer.from('review-round:one').toString('base64')}")`);
    expect(first.expression).not.toContain(reason);
    const longReason = `<!-- gm-review-verdict:long -->\n${'notes '.repeat(900)}`;
    await client.rework('42', longReason, 'review-round:long');
    const longCall = JSON.parse(String(fetchImpl.mock.calls[2]![1]?.body));
    expect(longCall.expression).toContain(Buffer.from(longReason).toString('base64'));
    await expect(client.rework('x', reason, 'key')).rejects.toThrow();
  });

  it('accepts a successful keyed replay', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        ...(fixture('control') as Record<string, unknown>),
        output: 'already ran\n__AIUR_CONTROL_EXIT__:0',
      }),
    );
    await expect(createAiurClient(daemon, fetchImpl).rework('42', 'reason', 'key')).resolves.toBeUndefined();
  });

  it('does not treat a failed rework control call as success', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        ...(fixture('control') as Record<string, unknown>),
        output: 'agent:rework was written but delivery failed\n__AIUR_CONTROL_EXIT__:1',
      }),
    );
    await expect(createAiurClient(daemon, fetchImpl).rework('42', 'reason', 'key')).rejects.toThrow(
      'aiur_rework_unconfirmed',
    );
  });

  it('reads queued and delivered ticket transcript pages', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse({ events: [{ body: 'marker', turn_id: 'turn-1' }], pagination: { next_cursor: '7' } }),
      );
    const client = createAiurClient(daemon, fetchImpl);
    expect(await client.ticketTranscript('42')).toEqual({
      events: [{ body: 'marker', turn_id: 'turn-1' }],
      nextCursor: '7',
    });
  });

  it('retains transcript roles for safe conversation projection', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        events: [
          { type: 'message', role: 'assistant', body: 'Reply', turn_id: 'turn-1', timestamp: '2026-11-27T00:00:00Z' },
          { type: 'message', role: 'tool', body: 'secret' },
        ],
        pagination: { next_cursor: null },
      }),
    );
    expect((await createAiurClient(daemon, fetchImpl).ticketTranscript('42')).events).toEqual([
      { body: 'Reply', turn_id: 'turn-1', role: 'assistant', timestamp: '2026-11-27T00:00:00Z' },
      { body: 'secret', turn_id: null, role: 'tool' },
    ]);
  });

  it('builds the exact allowlisted control expression and validates ids locally', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(fixture('control')));
    const client = createAiurClient(daemon, fetchImpl);

    await client.nudgeTodo(['12', '142']);
    const [, init] = fetchImpl.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      contract: 'aiur.control.call',
      contract_version: 1,
      expression: 'Aiur.AgentControlCLI.todo(["12","142"], only: true)',
      max_scope: 'write',
    });

    await expect(client.nudgeTodo(['abc'])).rejects.toThrow('Invalid issue identifier');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  // The daemon's ControlCall parser admits only module-qualified calls (`Aiur.AgentControlCLI.<fn>(...)`) and refuses a
  // bare `todo(...)` with 422 not_allowlisted; that refusal made every New Game draft create return 503 (core #2334).
  it('sends every control call module-qualified, as the daemon allowlist requires', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse({
        ...(fixture('control') as Record<string, unknown>),
        output: '{"features":[]}\n__AIUR_CONTROL_EXIT__:0\n',
      }),
    );
    const client = createAiurClient(daemon, fetchImpl);
    await client.buildOrderFeatures();
    await client.nudgeTodo(['7']);
    await client.enqueueTodo(['7']);
    await client.rework('7', 'why', 'key');

    const expressions = fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).expression as string);
    expect(expressions.slice(0, 3)).toEqual([
      'Aiur.AgentControlCLI.feature(op: :show, json: true)',
      'Aiur.AgentControlCLI.todo(["7"], only: true)',
      'Aiur.AgentControlCLI.todo(["7"], only: false, emit_exit_marker: true)',
    ]);
    for (const expression of expressions) expect(expression).toMatch(/^Aiur\.AgentControlCLI\.\w+\(/u);
  });

  it('reports a failed todo control result', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        ...(fixture('control') as Record<string, unknown>),
        output: 'could not queue\n__AIUR_CONTROL_EXIT__:1',
      }),
    );
    await expect(createAiurClient(daemon, fetchImpl).nudgeTodo(['42'])).rejects.toThrow('aiur_todo_failed');
  });

  it('queues a review phase without clearing other tickets and requires an affirmative exit marker', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          ...(fixture('control') as Record<string, unknown>),
          output: 'queued 1 ticket(s)\n__AIUR_CONTROL_EXIT__:0\n',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ ...(fixture('control') as Record<string, unknown>), output: 'unknown outcome' }),
      );
    const client = createAiurClient(daemon, fetchImpl);
    await client.enqueueTodo(['42']);
    const [, init] = fetchImpl.mock.calls[0]!;
    expect(JSON.parse(String(init?.body)).expression).toBe(
      'Aiur.AgentControlCLI.todo(["42"], only: false, emit_exit_marker: true)',
    );
    await expect(client.enqueueTodo(['42'])).rejects.toThrow('aiur_todo_unconfirmed');
  });

  it('uses the supervisor token for decision calls and requires it', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ decisions: [] }));
    await createAiurClient(daemon, fetchImpl).decisions({ ticket: '142', limit: 50 });
    const headers = new Headers(fetchImpl.mock.calls[0]![1]?.headers);
    expect(headers.get('authorization')).toBe('Bearer supervisor-secret');
    expect(headers.get('origin')).toBe(daemon.baseUrl);
    expect(headers.get('x-aiur-request')).toBe('1');
    expect(fetchImpl.mock.calls[0]![0]).toBe('http://127.0.0.1:4000/api/v1/decisions?ticket=142&limit=50');

    const withoutSupervisor = createAiurClient({ baseUrl: daemon.baseUrl, token: daemon.token }, fetchImpl);
    await expect(withoutSupervisor.decision('decision-1')).rejects.toBeInstanceOf(AiurConfigError);
  });

  it('lets a caller abort a slow decisions read', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ decisions: [] }));
    const controller = new AbortController();
    await createAiurClient(daemon, fetchImpl).decisions({}, controller.signal);
    expect(fetchImpl.mock.calls[0]![1]?.signal).toBe(controller.signal);
  });

  it('parses the canonical public decision answer shape and nullable metadata', async () => {
    const canonical = {
      ...decision,
      kind: null,
      options: [{ id: 'approve', label: 'Approve', description: null }],
      recommendation: { option_id: null, reason: null },
      context: { short_summary: 'Ship?', long_context_markdown: null },
      questions: [{ question: 'Ship?', options: [{ id: 'approve', label: 'Approve' }] }],
      answer: { selected_option_id: 'approve', custom_response: null },
      active_answer: { selected_option_id: 'approve', custom_response: null },
      decision_status: 'answered',
    };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(canonical));

    await expect(createAiurClient(daemon, fetchImpl).decision('decision-1')).resolves.toMatchObject(canonical);
  });

  // A Command's option media (aiur's public projection) must survive the parse: the game inbox renders it (#611).
  it('keeps the media a decision carries on its options', async () => {
    const media = {
      kind: 'image',
      mime_type: 'image/png',
      attachment_id: 'med_0123456789abcdef01234567',
      alt_text: 'A blob lying flat',
      caption: null,
      byte_size: 2048,
      width: 640,
      height: 480,
      duration_ms: null,
      locator: { kind: 'attachment', attachment_id: 'med_0123456789abcdef01234567' },
      poster: null,
    };
    const withMedia = { ...decision, options: [{ id: 'flat', label: 'Lie flat', media: [media] }] };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(withMedia));

    const parsed = await createAiurClient(daemon, fetchImpl).decision('decision-1');

    expect(parsed.options[0]!.media).toEqual([media]);
  });

  // The file behind an attachment is read through the decision media route with the supervisor token, and its body is
  // handed back unread so a large clip streams instead of being parsed as JSON.
  it('streams a decision media file through the supervisor-authorized media route', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'content-type': 'image/png' } }));

    const signal = AbortSignal.timeout(1000);
    const file = await createAiurClient(daemon, fetchImpl).decisionMedia('decision 1', 'med_abc', signal);

    expect(fetchImpl.mock.calls[0]![0]).toBe('http://127.0.0.1:4000/api/v1/decisions/decision%201/media/med_abc');
    expect(new Headers(fetchImpl.mock.calls[0]![1]?.headers).get('authorization')).toBe('Bearer supervisor-secret');
    // The caller's deadline reaches the request, so a stalled transfer can be aborted.
    expect(fetchImpl.mock.calls[0]![1]?.signal).toBe(signal);
    expect(file.mime).toBe('image/png');
    expect(new Uint8Array(await new Response(file.body).arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
  });

  it('reports a missing decision media file as a typed HTTP error', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404));

    await expect(createAiurClient(daemon, fetchImpl).decisionMedia('decision-1', 'med_abc')).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
    });
  });

  it('sends the minimal reversible decision answer required by a command', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ status: 'accepted', decision }, 202));

    await createAiurClient(daemon, fetchImpl).decide('decision-1', {
      option: 'approve',
      expected_version: 2,
      idempotency_key: 'ogm:cp_1:2',
      rationale: "Creator chose 'Approve' in the build chat",
    });

    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body))).toEqual({
      option_id: 'approve',
      expected_version: 2,
      idempotency_key: 'ogm:cp_1:2',
      rationale: "Creator chose 'Approve' in the build chat",
    });
  });

  it('sends a review answer’s option and its like/dislike map together', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ status: 'accepted', decision }, 202));
    const map = JSON.stringify({ kind: 'question_answers', answers: [{ option_id: 'v2', verdict: 'like' }] });

    await createAiurClient(daemon, fetchImpl).decide('decision-1', {
      option: 'v2',
      response: map,
      expected_version: 2,
      idempotency_key: 'ogm:player:cp_1:2',
      rationale: "Creator chose 'Voice 2' in the build chat. Reviewed the deck: liked Voice 2; disliked nothing",
    });

    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body))).toMatchObject({
      option_id: 'v2',
      custom_response: map,
      expected_version: 2,
      idempotency_key: 'ogm:player:cp_1:2',
    });
  });

  // #631: the supervisor `decide` route answered 403 to a creator's review, because aiur lets only a human take a
  // human_required decision. The creator's answer must go out under a grant scoped to the Command's ticket, never under
  // the supervisor token.
  it('answers as the creator under a ticket-scoped grant minted with the supervisor token', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ token: 'scope-grant', expires_at: '2026-11-08T08:00:00Z' }, 201))
      .mockResolvedValueOnce(jsonResponse({ command: {}, scope: {} }));
    const map = JSON.stringify({ kind: 'question_answers', answers: [{ option_id: 'v2', verdict: 'like' }] });

    await createAiurClient(daemon, fetchImpl).answerAsCreator('decision-1', {
      ticket: '42',
      principal: 'u_1',
      response: map,
      expected_version: 2,
      idempotency_key: 'decision-1:2',
      rationale: 'Reviewed the deck',
    });

    const [mint, answer] = fetchImpl.mock.calls;
    expect(mint![0]).toBe(`${daemon.baseUrl}/api/v1/commands/scope`);
    expect(new Headers(mint![1]?.headers).get('authorization')).toBe('Bearer supervisor-secret');
    expect(JSON.parse(String(mint![1]?.body))).toEqual({ principal: 'u_1', tickets: ['42'], expires_in: 60 });
    expect(answer![0]).toBe(`${daemon.baseUrl}/api/v1/commands/decision-1/answer`);
    expect(new Headers(answer![1]?.headers).get('authorization')).toBe('Bearer scope-grant');
    // aiur calls an option and a free-text response together ambiguous, so a review sends only the map.
    expect(JSON.parse(String(answer![1]?.body))).toEqual({
      custom_response: map,
      expected_version: 2,
      idempotency_key: 'decision-1:2',
      rationale: 'Reviewed the deck',
    });
  });

  it('surfaces a creator answer conflict as aiur’s status', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ token: 'scope-grant' }, 201))
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'command_conflict' } }, 409));

    await expect(
      createAiurClient(daemon, fetchImpl).answerAsCreator('decision-1', {
        ticket: '42',
        principal: 'u_1',
        option: 'v1',
        expected_version: 2,
        idempotency_key: 'decision-1:2',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('uses a comma-separated topics query for event pages', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(fixture('events-page')));

    await createAiurClient(daemon, fetchImpl).events(10, 100, ['ticket.142.#', 'ticket.143.#']);

    expect(fetchImpl.mock.calls[0]![0]).toBe(
      'http://127.0.0.1:4000/api/v1/events?after=10&limit=100&topics=ticket.142.%23%2Cticket.143.%23',
    );
  });

  it('omits the cursor for a head read, so aiur starts at head_seq instead of replaying from 0', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(fixture('events-page')));

    await createAiurClient(daemon, fetchImpl).events(undefined, 1, ['operator.notify.*']);

    expect(fetchImpl.mock.calls[0]![0]).toBe('http://127.0.0.1:4000/api/v1/events?limit=1&topics=operator.notify.*');
  });

  it('covers every read, control, extension, and health route', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(fixture('issue')))
      .mockResolvedValueOnce(jsonResponse(fixture('usage')))
      .mockResolvedValueOnce(jsonResponse(fixture('progress')))
      .mockResolvedValueOnce(jsonResponse({ action: 'pause' }, 202))
      .mockResolvedValueOnce(jsonResponse({ action: 'resume' }, 202))
      .mockResolvedValueOnce(jsonResponse(fixture('cancel-exited')))
      .mockResolvedValueOnce(jsonResponse(fixture('accounts')))
      .mockResolvedValueOnce(jsonResponse(fixture('capacity')))
      .mockResolvedValueOnce(jsonResponse(fixture('events-page')))
      .mockResolvedValueOnce(jsonResponse({ token: 'short-lived', expires_in_seconds: 300 }))
      .mockResolvedValueOnce(jsonResponse({ decisions: [] }))
      .mockResolvedValueOnce(jsonResponse(decision))
      .mockResolvedValueOnce(jsonResponse({ status: 'accepted', decision }, 202))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));
    const client = createAiurClient(daemon, fetchImpl);

    await client.issue('142');
    await client.usage('142');
    await client.progress('142', 7);
    await client.pause('142');
    await client.resume('142');
    await client.cancel('142');
    await client.accounts();
    await client.capacity();
    await client.events(10, 20, ['ticket.142.#']);
    await client.eventsToken();
    await client.decisions();
    await client.decision('decision-1');
    await client.decide('decision-1', {
      option: 'approve',
      expected_version: 2,
      idempotency_key: 'answer-1',
      rationale: 'The checks passed',
      confidence: 95,
      alternatives_considered: ['wait'],
      reversibility_belief: 'reversible',
    });
    await expect(client.healthz()).resolves.toBe(true);

    expect(fetchImpl.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
      [`${daemon.baseUrl}/api/v1/142`, 'GET'],
      [`${daemon.baseUrl}/api/v1/142/usage`, 'GET'],
      [`${daemon.baseUrl}/api/v1/142/progress?limit=7`, 'GET'],
      [`${daemon.baseUrl}/api/v1/142/pause`, 'POST'],
      [`${daemon.baseUrl}/api/v1/142/resume`, 'POST'],
      [`${daemon.baseUrl}/api/v1/142/cancel`, 'POST'],
      [`${daemon.baseUrl}/api/v1/usage/accounts`, 'GET'],
      [`${daemon.baseUrl}/api/v1/capacity`, 'GET'],
      [`${daemon.baseUrl}/api/v1/events?after=10&limit=20&topics=ticket.142.%23`, 'GET'],
      [`${daemon.baseUrl}/api/v1/events/token`, 'POST'],
      [`${daemon.baseUrl}/api/v1/decisions`, 'GET'],
      [`${daemon.baseUrl}/api/v1/decisions/decision-1`, 'GET'],
      [`${daemon.baseUrl}/api/v1/decisions/decision-1/decide`, 'POST'],
      [`${daemon.baseUrl}/healthz`, 'GET'],
    ]);

    for (const index of [3, 4, 5, 9, 12]) {
      const headers = new Headers(fetchImpl.mock.calls[index]![1]?.headers);
      expect(headers.get('origin')).toBe(daemon.baseUrl);
      expect(headers.get('x-aiur-request')).toBe('1');
    }
    expect(new Headers(fetchImpl.mock.calls[12]![1]?.headers).get('authorization')).toBe('Bearer supervisor-secret');
    expect(JSON.parse(String(fetchImpl.mock.calls[12]![1]?.body))).toEqual({
      option_id: 'approve',
      expected_version: 2,
      idempotency_key: 'answer-1',
      rationale: 'The checks passed',
      confidence: 95,
      alternatives_considered: ['wait'],
      reversibility_belief: 'reversible',
    });
  });

  it('throws typed HTTP errors with aiur status and code', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ error: { code: 'usage_unavailable', message: 'Usage unavailable' } }, 503));

    const promise = createAiurClient(daemon, fetchImpl).usage('142');
    await expect(promise).rejects.toBeInstanceOf(AiurHttpError);
    await expect(promise).rejects.toMatchObject({ status: 503, code: 'usage_unavailable' });
  });

  it('wraps fetch failures without exposing the token', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error('connect ECONNREFUSED'));

    await expect(createAiurClient(daemon, fetchImpl).issue('142')).rejects.toBeInstanceOf(AiurUnavailableError);
    await expect(createAiurClient(daemon, fetchImpl).issue('142')).rejects.not.toHaveProperty(
      'message',
      expect.stringContaining(daemon.token),
    );
  });

  it('wraps response-body transport failures as unavailable', async () => {
    const response = new Response('{}');
    vi.spyOn(response, 'text').mockRejectedValue(new Error('socket closed'));
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(response);

    await expect(createAiurClient(daemon, fetchImpl).issue('142')).rejects.toBeInstanceOf(AiurUnavailableError);
  });
});
