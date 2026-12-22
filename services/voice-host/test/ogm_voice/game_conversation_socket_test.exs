defmodule OgmVoice.GameConversationSocketTest do
  use ExUnit.Case, async: false

  alias OgmVoice.Test.{ApiStub, WsClient}
  alias VoiceConverse.{Events, SessionRegistry}
  alias VoiceConverse.Testing.FakeProvider

  @socket_timeout 10_000
  @token_secret "ogm-e2e-token-secret-0123456789abcdef"
  @internal_secret "ogm-e2e-internal-secret-0123456789abcdef"
  @target %{
    "kind" => "game_conversation",
    "game_id" => "g1",
    "creator_id" => "u1",
    "session_id" => "2d4ef52e-dff0-4ab0-aa81-130969d28704",
    "branch_id" => "version-2"
  }

  setup do
    render_dir = Path.join(System.tmp_dir!(), "ogm_voice_game_#{System.unique_integer([:positive])}")
    {stub, api_url} = ApiStub.start!(self())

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
      token_secret: fn -> @token_secret end,
      internal_secret: fn -> @internal_secret end
    }

    host =
      start_supervised!(%{
        id: :host,
        start: {Supervisor, :start_link, [OgmVoice.Application.children(config), [strategy: :one_for_one]]},
        type: :supervisor
      })

    {:voice_socket, pid, _, _} = host |> Supervisor.which_children() |> List.keyfind(:voice_socket, 0)
    {:ok, {{127, 0, 0, 1}, port}} = ThousandIsland.listener_info(pid)
    %{port: port}
  end

  test "private game voice sends only creator speech to its browser with a distinct ID per turn", %{port: port} do
    {:ok, ws} = WsClient.connect(port, "/?token=" <> token(), @socket_timeout)
    ws = WsClient.send_json(ws, %{v: 1, type: "start", target: @target})

    {listening, ws} =
      WsClient.await(
        ws,
        fn frame ->
          match?(%{"type" => "state", "state" => "listening"}, frame) or match?(%{"type" => "error"}, frame)
        end,
        @socket_timeout
      )

    assert %{"type" => "state", "state" => "listening", "capabilities" => %{"text" => false}} = listening

    registry = SessionRegistry.name(OgmVoice.Config.instance())
    [session] = Registry.select(registry, [{{:"$1", :"$2", :_}, [{:is_binary, :"$1"}], [:"$2"]}])
    state = :sys.get_state(session)
    assert state.config.allowed_tools == []
    provider = state.provider_ref

    :ok = FakeProvider.emit(provider, %Events.UserTranscript{text: "Move", final?: false})
    {partial, ws} = WsClient.await(ws, &match?(%{"type" => "transcript"}, &1), @socket_timeout)
    assert %{"kind" => "partial", "text" => "Move"} = partial

    :ok = FakeProvider.emit(provider, %Events.AgentText{turn_id: "a1", text: "Wrong answer", final?: true})
    :ok = FakeProvider.emit(provider, %Events.AgentAudio{turn_id: "a1", format: :pcm_16000, data_b64: "AA=="})
    :ok = FakeProvider.emit(provider, %Events.UserTranscript{text: "…", final?: true})
    :ok = FakeProvider.emit(provider, %Events.UserTranscript{text: "Move the door", final?: true})

    {final, ws} =
      WsClient.await(ws, &(&1["type"] in ["transcript", "agent_audio", "agent_text", "delivery"]), @socket_timeout)

    assert %{"type" => "transcript", "kind" => "final", "text" => "Move the door", "turn_id" => turn_id} = final
    assert is_binary(turn_id) and turn_id != ""

    # Repeating the same words aloud is a new turn, not a duplicate frame.
    :ok = FakeProvider.emit(provider, %Events.UserTranscript{text: "Move the door", final?: true})
    {second, ws} = WsClient.await(ws, &match?(%{"type" => "transcript"}, &1), @socket_timeout)
    assert second["turn_id"] != turn_id

    :ok =
      FakeProvider.emit(provider, %Events.ToolCall{
        call_id: "c1",
        name: "propose_instruction",
        params: %{"text" => "Move the door"}
      })

    ws = WsClient.send_json(ws, %{v: 1, type: "text", text: "Open the door"})
    {error, ws} = WsClient.await(ws, &(&1["type"] in ["error", "draft"]), @socket_timeout)
    assert %{"type" => "error", "code" => "capability_unavailable"} = error
    refute_receive {:api_stub, _, _, _, _}, 350

    ws = WsClient.send_json(ws, %{v: 1, type: "end"})
    assert {%{"type" => "ended"}, _ws} = WsClient.await(ws, &match?(%{"type" => "ended"}, &1), @socket_timeout)
  end

  test "the private call cannot switch to a different game branch", %{port: port} do
    {:ok, ws} = WsClient.connect(port, "/?token=" <> token(), @socket_timeout)
    ws = WsClient.send_json(ws, %{v: 1, type: "start", target: Map.put(@target, "branch_id", "main")})
    assert {%{"type" => "error"}, _ws} = WsClient.await(ws, &match?(%{"type" => "error"}, &1), @socket_timeout)
  end

  test "the private target requires a bounded branch identity" do
    assert {:ok, "game_conversation:g1:u1:2d4ef52e-dff0-4ab0-aa81-130969d28704"} = OgmVoice.Target.key(@target)
    assert :error = OgmVoice.Target.key(Map.delete(@target, "branch_id"))
    assert :error = OgmVoice.Target.key(Map.put(@target, "branch_id", ""))
    assert :error = OgmVoice.Target.key(Map.put(@target, "branch_id", String.duplicate("x", 129)))
  end

  defp token do
    claims = %{scope: "converse", sub: "u1", exp: System.os_time(:second) + 300, nonce: "test-nonce", target: @target}
    body = "vct1." <> Base.url_encode64(Jason.encode!(claims), padding: false)
    body <> "." <> Base.url_encode64(:crypto.mac(:hmac, :sha256, @token_secret, body), padding: false)
  end
end
