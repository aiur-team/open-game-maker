defmodule OgmVoice.E2EFakeProviderTest do
  # The whole path with no provider key: API-format token → real WebSocket → FakeProvider session →
  # draft → confirm → the API stub receives the instruct callback → `delivery: delivered`.
  use ExUnit.Case, async: false
  import ExUnit.CaptureLog

  alias OgmVoice.Test.{ApiStub, WsClient}
  alias VoiceConverse.{Events, SessionRegistry}
  alias VoiceConverse.Testing.FakeProvider

  @token_secret "ogm-e2e-token-secret-0123456789abcdef"
  @internal_secret "ogm-e2e-internal-secret-0123456789abcdef"
  @target %{"kind" => "build", "game_id" => "g1", "job_id" => "j1", "ticket" => "142", "creator_id" => "u1"}

  defmodule FakeDictation do
    def start(opts) do
      owner = Keyword.fetch!(opts, :owner)
      test = Keyword.fetch!(opts, :test)
      send(test, {:dictation_started, owner})
      Agent.start(fn -> %{owner: owner, test: test} end)
    end

    def push(pid, audio) do
      %{test: test} = Agent.get(pid, & &1)
      send(test, {:dictation_audio, audio})
    end

    def commit(pid) do
      %{owner: owner, test: test} = Agent.get(pid, & &1)
      send(test, :dictation_committed)
      send(owner, {:voice_transcript, :final, "make the door blue"})
      send(owner, {:voice_closed})
    end

    def stop(pid) do
      if Process.alive?(pid), do: Agent.stop(pid)
      :ok
    end
  end

  setup context do
    render_dir = Path.join(System.tmp_dir!(), "ogm_voice_e2e_#{System.unique_integer([:positive])}")

    {stub, api_url} =
      ApiStub.start!(
        self(),
        Map.get(context, :api_status, 200),
        Map.get(context, :api_delay_ms, 0),
        Map.get(context, :api_body)
      )

    on_exit(fn ->
      Process.exit(stub, :shutdown)
      File.rm_rf!(render_dir)
    end)

    config = %OgmVoice.Config{
      port: 0,
      internal_port: 0,
      provider: "fake",
      llm: "fake",
      max_sessions: 2,
      api_internal_url: api_url,
      render_dir: render_dir,
      dictation_transcriber: FakeDictation,
      dictation_transcriber_opts: [test: self()],
      token_secret: fn ->
        Process.sleep(Map.get(context, :token_delay, 0))
        @token_secret
      end,
      internal_secret: fn -> @internal_secret end
    }

    host =
      start_supervised!(%{
        id: :host,
        start: {Supervisor, :start_link, [OgmVoice.Application.children(config), [strategy: :one_for_one]]},
        type: :supervisor
      })

    %{port: listener_port(host, :voice_socket), internal_port: listener_port(host, :internal_http)}
  end

  test "a minted token opens a conversation that delivers a confirmed draft to the API", %{port: port} do
    {:ok, ws} = WsClient.connect(port, "/?token=" <> token("u1"))
    ws = WsClient.send_json(ws, %{v: 1, type: "start", target: @target})
    {_, ws} = WsClient.await(ws, &match?(%{"type" => "state", "state" => "listening"}, &1))
    provider = provider_ref()

    :ok = FakeProvider.emit(provider, %Events.UserTranscript{text: "Make it red", final?: true})
    :ok = FakeProvider.emit(provider, %Events.AgentText{turn_id: "t1", text: "What should change?", final?: true})
    {frame, ws} = WsClient.await(ws, &match?(%{"type" => "agent_text"}, &1))
    assert %{"text" => "What should change?", "final" => true} = frame

    assert_receive {:api_stub, "POST", "/internal/voice/transcript", [@internal_secret], creator_body}, 2_000
    assert_receive {:api_stub, "POST", "/internal/voice/transcript", [@internal_secret], agent_body}, 2_000

    assert %{
             "actor" => "creator",
             "conversation_id" => conversation_id,
             "target" => @target,
             "text" => "Make it red",
             "turn_id" => "user-1"
           } = Jason.decode!(creator_body)

    assert %{
             "actor" => "agent",
             "conversation_id" => ^conversation_id,
             "target" => @target,
             "text" => "What should change?",
             "turn_id" => "t1"
           } = Jason.decode!(agent_body)

    :ok =
      FakeProvider.emit(provider, %Events.ToolCall{
        call_id: "c1",
        name: "propose_instruction",
        params: %{"text" => "make the door red"}
      })

    {draft, ws} = WsClient.await(ws, &match?(%{"type" => "draft"}, &1))
    assert %{"status" => "proposed", "text" => "make the door red", "draft_id" => draft_id} = draft
    refute_received {:api_stub, _, _, _, _}

    ws = WsClient.send_json(ws, %{v: 1, type: "confirm_draft", draft_id: draft_id})
    assert_receive {:api_stub, "POST", "/internal/voice/instruct", [@internal_secret], body}, 2_000

    assert %{"text" => "make the door red", "idempotency_key" => ^draft_id, "kind" => "instruct", "target" => @target} =
             Jason.decode!(body)

    {delivery, ws} = WsClient.await(ws, &match?(%{"type" => "delivery", "status" => "delivered"}, &1))
    assert delivery["draft_id"] == draft_id

    ws = WsClient.send_json(ws, %{v: 1, type: "end"})
    assert {%{"type" => "ended"}, _ws} = WsClient.await(ws, &match?(%{"type" => "ended"}, &1))
  end

  @tag api_body:
         ~s({"executor_delivery":{"status":"queued","message_id":"req_3","request_id":3,"turn_marker":"a0c1d2e3f4a5b6c7","pointed":true}})
  test "Executor voice relays creator turns and receipts across reconnects", %{port: port} do
    target = %{
      "kind" => "executor",
      "game_id" => "core",
      "creator_id" => "u1",
      "session_id" => "b9d268fe-178c-4c7b-a71e-9ab813479700"
    }

    {:ok, ws} = WsClient.connect(port, "/?token=" <> token("u1", target: target))
    ws = WsClient.send_json(ws, %{v: 1, type: "start", target: target})
    {listening, ws} = WsClient.await(ws, &match?(%{"type" => "state", "state" => "listening"}, &1))
    assert listening["capabilities"] == %{"text" => true}
    provider = provider_ref()

    ws = WsClient.send_json(ws, %{v: 1, type: "text", text: String.duplicate("😀", 4_001)})

    assert {%{"type" => "error", "code" => "unsupported_frame"}, ws} =
             WsClient.await(ws, &match?(%{"type" => "error"}, &1))

    opening_text = String.duplicate("語", 8_000)
    ws = WsClient.send_json(ws, %{v: 1, type: "text", text: opening_text})
    assert_receive {:api_stub, "POST", "/internal/voice/transcript", [@internal_secret], opening_body}, 2_000

    assert %{
             "actor" => "creator",
             "conversation_id" => id,
             "target" => ^target,
             "text" => ^opening_text,
             "turn_id" => "user-1"
           } = Jason.decode!(opening_body)

    {opening, ws} = WsClient.await(ws, &match?(%{"type" => "delivery"}, &1))

    assert %{"draft_id" => "user-1", "status" => "queued", "pointed" => true, "request_id" => 3, "input" => "text"} =
             opening

    assert opening["turn_marker"] == "a0c1d2e3f4a5b6c7"

    :ok = FakeProvider.emit(provider, %Events.AgentText{turn_id: "a1", text: "Generic agent", final?: true})
    :ok = FakeProvider.emit(provider, %Events.AgentAudio{turn_id: "a1", format: :pcm_16000, data_b64: "AA=="})
    ws = WsClient.send_json(ws, %{v: 1, type: "audio", data_b64: "AA=="})
    assert audio_reaches_provider?(provider)
    :ok = FakeProvider.emit(provider, %Events.UserTranscript{text: "Move this button", final?: true})
    assert_receive {:api_stub, "POST", "/internal/voice/transcript", [@internal_secret], spoken_body}, 2_000

    assert %{
             "actor" => "creator",
             "conversation_id" => ^id,
             "target" => ^target,
             "text" => "Move this button",
             "turn_id" => "user-2"
           } = Jason.decode!(spoken_body)

    {spoken, ws} = WsClient.await(ws, &(&1["type"] in ["delivery", "agent_audio", "agent_text"]))
    assert %{"type" => "delivery", "draft_id" => "user-2", "pointed" => true, "request_id" => 3} = spoken
    refute Map.has_key?(spoken, "input")
    refute_received {:api_stub, _, _, _, _}
    Mint.HTTP.close(ws.conn)

    {:ok, resumed} = WsClient.connect(port, "/?token=" <> token("u1", target: target, nonce: "renewed"))
    resumed = WsClient.send_json(resumed, %{v: 1, type: "start", target: target})
    {replayed_opening, resumed} = WsClient.await(resumed, &match?(%{"type" => "delivery"}, &1))
    assert replayed_opening == opening
    {replayed, resumed} = WsClient.await(resumed, &match?(%{"type" => "delivery"}, &1))
    assert replayed == spoken
    :ok = FakeProvider.emit(provider, %Events.UserTranscript{text: "And the label", final?: true})
    assert_receive {:api_stub, "POST", "/internal/voice/transcript", [@internal_secret], resumed_body}, 2_000
    assert %{"conversation_id" => ^id, "turn_id" => "user-3", "text" => "And the label"} = Jason.decode!(resumed_body)

    resumed = WsClient.send_json(resumed, %{v: 1, type: "end"})
    assert {%{"type" => "ended"}, _ws} = WsClient.await(resumed, &match?(%{"type" => "ended"}, &1))
  end

  @tag api_status: 404, api_delay_ms: 100, api_body: ~s({"error":"voice_target_not_found"})
  test "Executor voice reports an expired API binding without retrying its queued turns", %{port: port} do
    assert_executor_terminal_error(port, "The voice session expired. Start another call.")
  end

  @tag api_status: 403, api_delay_ms: 100, api_body: ~s({"error":"voice_access_revoked"})
  test "Executor voice reports revoked access without retrying its queued turns", %{port: port} do
    assert_executor_terminal_error(port, "Access to this voice session was revoked.")
  end

  @tag api_status: 409, api_delay_ms: 100, api_body: ~s({"error":"executor_unavailable"})
  test "Executor voice reports a daemon refusal without retrying its queued turns", %{port: port} do
    assert_executor_terminal_error(port, "The Executor cannot accept voice messages right now. Try again later.")
  end

  defp assert_executor_terminal_error(port, message) do
    target = %{
      "kind" => "executor",
      "game_id" => "core",
      "creator_id" => "u1",
      "session_id" => "b9d268fe-178c-4c7b-a71e-9ab813479700"
    }

    {:ok, ws} = WsClient.connect(port, "/?token=" <> token("u1", target: target))
    ws = WsClient.send_json(ws, %{v: 1, type: "start", target: target})
    {_, ws} = WsClient.await(ws, &match?(%{"type" => "state", "state" => "listening"}, &1))
    ws = WsClient.send_json(ws, %{v: 1, type: "text", text: "First turn"})
    assert_receive {:api_stub, "POST", "/internal/voice/transcript", [@internal_secret], body}
    assert %{"text" => "First turn"} = Jason.decode!(body)
    ws = WsClient.send_json(ws, %{v: 1, type: "text", text: "Queued turn"})

    {error, ws} = WsClient.await(ws, &(&1["type"] in ["delivery", "error"]))

    assert %{
             "type" => "error",
             "code" => "session_expired",
             "message" => ^message
           } =
             error

    Mint.HTTP.close(ws.conn)
    {:ok, resumed} = WsClient.connect(port, "/?token=" <> token("u1", target: target, nonce: "renewed"))
    resumed = WsClient.send_json(resumed, %{v: 1, type: "start", target: target})
    {replayed, resumed} = WsClient.await(resumed, &(&1["type"] in ["delivery", "error"]))
    assert replayed == error
    resumed = WsClient.send_json(resumed, %{v: 1, type: "text", text: "Late turn"})
    refute_receive {:api_stub, "POST", "/internal/voice/transcript", _, _}, 350

    resumed = WsClient.send_json(resumed, %{v: 1, type: "end"})
    assert {%{"type" => "ended"}, _ws} = WsClient.await(resumed, &match?(%{"type" => "ended"}, &1))
  end

  @tag api_body: ~s({"delivery_id":"d-1","status":"needs_choice"})
  test "the fake provider reads budget details and keeps a needs-choice session live", %{
    port: port,
    internal_port: internal_port
  } do
    budget = "Remaining today: 2.0 stars (40%). Resets at 12:00 am. Free slots: 1 new game, 2 edits. Queued: none."
    sizes = "Rough sizes: small ≈ 0.5 star, medium ≈ 1–2, large ≈ 3–5, huge ≈ 6+ (low confidence)."
    assert :ok = push_briefing(internal_port, budget, sizes)

    {:ok, ws} = WsClient.connect(port, "/?token=" <> token("u1"))
    ws = WsClient.send_json(ws, %{v: 1, type: "start", target: @target})
    {_, _ws} = WsClient.await(ws, &match?(%{"type" => "state", "state" => "listening"}, &1))
    provider = provider_ref()
    test = self()
    Agent.update(provider, &Map.put(&1, :call_observer, test))

    :ok =
      FakeProvider.emit(provider, %Events.ToolCall{
        call_id: "budget",
        name: "get_details",
        params: %{"section" => "budget"}
      })

    assert_receive {:fake_provider, :tool_result, "budget", %{text: details, is_error: false}}, 1_000
    assert details =~ "Remaining today"
    assert details =~ "Rough sizes"

    waiting_on = "Doesn't fit today: trim, split, queue for 12:00 am, or ask an admin"
    assert :ok = push_briefing(internal_port, budget, sizes, waiting_on)
    :ok = FakeProvider.emit(provider, %Events.ToolCall{call_id: "status", name: "get_status", params: %{}})
    assert_receive {:fake_provider, :tool_result, "status", %{text: status, is_error: false}}, 1_000
    assert status =~ waiting_on

    :ok =
      FakeProvider.emit(provider, %Events.ToolCall{
        call_id: "later",
        name: "propose_instruction",
        params: %{"text" => "[later] add a boss"}
      })

    {draft, ws} = WsClient.await(ws, &match?(%{"type" => "draft"}, &1))
    ws = WsClient.send_json(ws, %{v: 1, type: "confirm_draft", draft_id: draft["draft_id"]})
    assert_receive {:api_stub, "POST", "/internal/voice/instruct", [@internal_secret], body}, 2_000
    assert %{"text" => "[later] add a boss"} = Jason.decode!(body)

    assert {%{"type" => "delivery", "status" => "delivered"}, _ws} =
             WsClient.await(ws, &match?(%{"type" => "delivery", "status" => "delivered"}, &1))
  end

  @tag api_status: 500
  test "an API that refuses the instruction reports delivery failed", %{port: port} do
    {:ok, ws} = WsClient.connect(port, "/?token=" <> token("u1"))
    ws = WsClient.send_json(ws, %{v: 1, type: "start", target: @target})
    {_, ws} = WsClient.await(ws, &match?(%{"type" => "state", "state" => "listening"}, &1))

    :ok =
      FakeProvider.emit(provider_ref(), %Events.ToolCall{
        call_id: "c1",
        name: "propose_instruction",
        params: %{"text" => "x"}
      })

    {%{"draft_id" => draft_id}, ws} = WsClient.await(ws, &match?(%{"type" => "draft"}, &1))
    ws = WsClient.send_json(ws, %{v: 1, type: "confirm_draft", draft_id: draft_id})
    assert_receive {:api_stub, "POST", _, _, _}, 2_000

    assert {%{"draft_id" => ^draft_id}, _} =
             WsClient.await(ws, &match?(%{"type" => "delivery", "status" => "failed"}, &1))
  end

  test "a bad token closes the socket with 4401 before any session", %{port: port} do
    for path <- ["/?token=vct1.bad.token", "/", "/?token=" <> token("u1", secret: String.duplicate("x", 40))] do
      {:ok, ws} = WsClient.connect(port, path)
      assert {{:close, 4401, "unauthorized"}, _} = WsClient.await(ws, &match?({:close, _, _}, &1))
    end

    assert sessions() == []
  end

  test "a dictate token streams audio once and returns the final transcript", %{port: port} do
    dictation_token = token("u1", scope: "dictate", nonce: "dictation-one")
    {:ok, ws} = WsClient.connect(port, "/?mode=dictate&token=" <> dictation_token)
    assert_receive {:dictation_started, _owner}

    ws = WsClient.send_json(ws, %{v: 1, type: "audio", data_b64: "AA=="})
    assert_receive {:dictation_audio, "AA=="}
    ws = WsClient.send_json(ws, %{v: 1, type: "commit"})
    assert_receive :dictation_committed

    {transcript, ws} = WsClient.await(ws, &match?(%{"type" => "transcript", "kind" => "final"}, &1))
    assert transcript["text"] == "make the door blue"
    assert {%{"type" => "ended"}, _ws} = WsClient.await(ws, &match?(%{"type" => "ended"}, &1))

    {:ok, replay} = WsClient.connect(port, "/?mode=dictate&token=" <> dictation_token)

    assert {%{"type" => "error", "code" => "token_replayed"}, _replay} =
             WsClient.await(replay, &match?(%{"type" => "error"}, &1))
  end

  @tag token_delay: 120
  test "a slow local verifier still admits a valid dictation token", %{port: port} do
    {:ok, _ws} = WsClient.connect(port, "/?mode=dictate&token=" <> token("u1", scope: "dictate", nonce: "slow-token"))
    assert_receive {:dictation_started, _owner}, 2_000
  end

  test "dictation refuses a conversation token before starting the transcriber", %{port: port} do
    value = token("u1")

    log =
      capture_log(fn ->
        {:ok, ws} = WsClient.connect(port, "/?mode=dictate&token=" <> value)
        assert {{:close, 4401, "unauthorized"}, _} = WsClient.await(ws, &match?({:close, _, _}, &1))
      end)

    assert log =~ "dictation socket admission rejected"
    refute log =~ value
    refute_receive {:dictation_started, _owner}
  end

  test "a token cannot open a target that names another creator", %{port: port} do
    {:ok, ws} = WsClient.connect(port, "/?token=" <> token("u2"))
    ws = WsClient.send_json(ws, %{v: 1, type: "start", target: @target})
    assert {%{"type" => "error"}, _} = WsClient.await(ws, &match?(%{"type" => "error"}, &1))
    assert sessions() == []
  end

  test "a token cannot be replayed for another target owned by the same creator", %{port: port} do
    {:ok, ws} = WsClient.connect(port, "/?token=" <> token("u1"))
    ws = WsClient.send_json(ws, %{v: 1, type: "start", target: %{@target | "job_id" => "j2"}})
    assert {%{"type" => "error"}, _} = WsClient.await(ws, &match?(%{"type" => "error"}, &1))
    assert sessions() == []
  end

  @tag api_body: ~s({})
  test "a malformed successful API response reports delivery failed", %{port: port} do
    {:ok, ws} = WsClient.connect(port, "/?token=" <> token("u1"))
    ws = WsClient.send_json(ws, %{v: 1, type: "start", target: @target})
    {_, ws} = WsClient.await(ws, &match?(%{"type" => "state", "state" => "listening"}, &1))

    :ok =
      FakeProvider.emit(provider_ref(), %Events.ToolCall{
        call_id: "c1",
        name: "propose_instruction",
        params: %{"text" => "x"}
      })

    {%{"draft_id" => draft_id}, ws} = WsClient.await(ws, &match?(%{"type" => "draft"}, &1))
    ws = WsClient.send_json(ws, %{v: 1, type: "confirm_draft", draft_id: draft_id})
    assert_receive {:api_stub, "POST", _, _, _}, 2_000

    assert {%{"draft_id" => ^draft_id}, _} =
             WsClient.await(ws, &match?(%{"type" => "delivery", "status" => "failed"}, &1))
  end

  test "text input is refused: voice only in V1", %{port: port} do
    {:ok, ws} = WsClient.connect(port, "/?token=" <> token("u1"))
    ws = WsClient.send_json(ws, %{v: 1, type: "text", text: "hello"})
    assert {%{"code" => "unsupported_frame"}, _} = WsClient.await(ws, &match?(%{"type" => "error"}, &1))
  end

  test "the internal port serves health with the provider name", %{internal_port: port} do
    assert health(port) == %{
             "ok" => true,
             "service" => "voice-host",
             "provider" => "fake",
             "sessions" => 0,
             "draining" => false
           }
  end

  # #2285: a deploy drains the host instead of cutting live calls.
  test "health counts live calls; a drained host keeps them and refuses new ones", %{
    port: port,
    internal_port: internal_port
  } do
    {:ok, call} = WsClient.connect(port, "/?token=" <> token("u1"))
    call = WsClient.send_json(call, %{v: 1, type: "start", target: @target})
    {_, call} = WsClient.await(call, &match?(%{"type" => "state", "state" => "listening"}, &1))
    {:ok, dictation} = WsClient.connect(port, "/?mode=dictate&token=" <> token("u1", scope: "dictate", nonce: "drain"))
    {:ok, _refused} = WsClient.connect(port, "/?token=" <> token("u1", secret: "wrong-secret-0123456789abcdef"))
    assert %{"sessions" => 2, "draining" => false} = health(port_after(internal_port, 2))

    assert {401, _} = drain(internal_port, "wrong")
    assert {200, %{"sessions" => 2, "draining" => true}} = drain(internal_port, @internal_secret)

    assert {:error, %Mint.WebSocket.UpgradeFailureError{status_code: 503}} =
             connect_apart(port, "/?token=" <> token("u1"))

    assert {:error, %Mint.WebSocket.UpgradeFailureError{status_code: 503}} =
             connect_apart(port, "/?mode=dictate&token=" <> token("u1", scope: "dictate", nonce: "late"))

    # The live call still works while the host drains.
    :ok = FakeProvider.emit(provider_ref(), %Events.AgentText{turn_id: "t1", text: "Still here.", final?: true})
    assert {%{"text" => "Still here."}, call} = WsClient.await(call, &match?(%{"type" => "agent_text"}, &1))

    Mint.HTTP.close(call.conn)
    Mint.HTTP.close(dictation.conn)
    assert %{"sessions" => 0, "draining" => true} = health(port_after(internal_port, 0))
  end

  # Connects from its own process: frames still arriving for this test's open sockets must not reach the handshake.
  defp connect_apart(port, path), do: fn -> WsClient.connect(port, path) end |> Task.async() |> Task.await()

  defp health(port) do
    {:ok, {{_, 200, _}, _, body}} = :httpc.request(~c"http://127.0.0.1:#{port}/healthz")
    Jason.decode!(body)
  end

  # Socket processes register and exit asynchronously to the client; wait until the count settles.
  defp port_after(port, sessions, tries \\ 40) do
    if tries > 0 and health(port)["sessions"] != sessions do
      Process.sleep(50)
      port_after(port, sessions, tries - 1)
    else
      port
    end
  end

  defp drain(port, secret) do
    headers = [{~c"authorization", String.to_charlist("Bearer " <> secret)}]
    request = {~c"http://127.0.0.1:#{port}/internal/drain", headers, ~c"application/json", ""}
    {:ok, {{_, status, _}, _, body}} = :httpc.request(:post, request, [], [])
    {status, Jason.decode!(body)}
  end

  # The API mints in TypeScript (services/api/src/voice/token.ts); this reproduces that format
  # independently of the host's issuer, so the socket is opened with a token the host did not mint.
  defp token(sub, opts \\ []) do
    secret = Keyword.get(opts, :secret, @token_secret)
    target = Keyword.get(opts, :target, Map.put(@target, "creator_id", sub))

    claims = %{
      scope: Keyword.get(opts, :scope, "converse"),
      sub: sub,
      exp: System.os_time(:second) + 300,
      nonce: Keyword.get(opts, :nonce, "AAAAAAAAAAAAAAAA"),
      target: target
    }

    body = "vct1." <> Base.url_encode64(Jason.encode!(claims), padding: false)
    body <> "." <> Base.url_encode64(:crypto.mac(:hmac, :sha256, secret, body), padding: false)
  end

  defp sessions do
    Registry.select(SessionRegistry.name(OgmVoice.Config.instance()), [{{:"$1", :"$2", :_}, [], [{{:"$1", :"$2"}}]}])
  end

  defp provider_ref do
    [{_id, session}] = Enum.filter(sessions(), fn {key, _pid} -> is_binary(key) end)
    :sys.get_state(session).provider_ref
  end

  defp audio_reaches_provider?(provider, attempts \\ 20)
  defp audio_reaches_provider?(_provider, 0), do: false

  defp audio_reaches_provider?(provider, attempts) do
    if {:push_audio, "AA=="} in FakeProvider.calls(provider) do
      true
    else
      Process.sleep(5)
      audio_reaches_provider?(provider, attempts - 1)
    end
  end

  defp push_briefing(port, budget, sizes, waiting_on \\ nil) do
    body =
      Jason.encode!(%{
        target_key: "build:j1",
        observed_at: "2026-11-01T05:10:00Z",
        summary: "Building",
        current_task: "Placing the first room",
        next_steps: [],
        waiting_on: waiting_on,
        questions: [],
        extra: [%{title: "Budget", text: budget}],
        sections: [
          %{id: "budget", text: budget <> "\n" <> sizes},
          %{id: "progress", text: "Building: placing the first room"},
          %{id: "estimate", text: sizes}
        ]
      })

    request =
      {~c"http://127.0.0.1:#{port}/internal/briefing", [{~c"x-ogm-internal", String.to_charlist(@internal_secret)}],
       ~c"application/json", body}

    case :httpc.request(:post, request, [], []) do
      {:ok, {{_version, 204, _reason}, _headers, _body}} -> :ok
      other -> {:error, other}
    end
  end

  defp listener_port(host, id) do
    {^id, pid, _, _} = host |> Supervisor.which_children() |> List.keyfind(id, 0)
    {:ok, {{127, 0, 0, 1}, port}} = ThousandIsland.listener_info(pid)
    port
  end
end
