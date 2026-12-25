defmodule OgmVoice.OpenAIHostTest do
  # The host as an OpenAI-only operator runs it: real config, real browser socket, stand-in OpenAI.
  use ExUnit.Case, async: false

  alias OgmVoice.Config
  alias OgmVoice.Test.{OpenAIStub, WsClient}

  @token_secret "ogm-openai-token-secret-0123456789abcdef"
  @keys ["OPENAI_API_KEY", "ELEVENLABS_API_KEY"]

  setup do
    previous = Map.new(@keys, &{&1, System.get_env(&1)})

    on_exit(fn ->
      Enum.each(previous, fn {name, value} ->
        if value, do: System.put_env(name, value), else: System.delete_env(name)
      end)
    end)

    System.put_env("OPENAI_API_KEY", "openai-test-key")
    System.delete_env("ELEVENLABS_API_KEY")
    dir = Path.join(System.tmp_dir!(), "ogm_voice_openai_#{System.unique_integer([:positive])}")
    on_exit(fn -> File.rm_rf!(dir) end)
    cleanup_root = Path.join(dir, "cleanup")
    File.mkdir_p!(cleanup_root)
    File.chmod!(cleanup_root, 0o700)

    config =
      Config.from_env!(%{
        "OGM_VOICE_PROVIDER" => "openai_realtime",
        "OGM_VOICE_LLM" => "gpt-realtime-2.1",
        "OGM_VOICE_CLEANUP_ROOT" => cleanup_root,
        "OGM_VOICE_RENDER_DIR" => Path.join(dir, "renders"),
        "OGM_VOICE_TOKEN_SECRET" => @token_secret,
        "OGM_VOICE_INTERNAL_SECRET" => String.duplicate("i", 32),
        "OGM_API_INTERNAL_URL" => "http://127.0.0.1:1"
      })

    [api_key_fun: key] = Config.dictation(config)[:transcriber_opts]

    config = %{
      config
      | port: 0,
        internal_port: 0,
        token_secret: fn -> @token_secret end,
        dictation_transcriber_opts: [api_key_fun: key, url: OpenAIStub.start!(self())]
    }

    host =
      start_supervised!(%{
        id: :host,
        start: {Supervisor, :start_link, [OgmVoice.Application.children(config), [strategy: :one_for_one]]},
        type: :supervisor
      })

    {_id, listener, _type, _modules} = host |> Supervisor.which_children() |> List.keyfind(:voice_socket, 0)
    {:ok, {_ip, port}} = ThousandIsland.listener_info(listener)
    {:ok, ws} = WsClient.connect(port, "/?mode=dictate&token=" <> token())
    assert_receive {:openai_upgrade, _path, ["Bearer openai-test-key"]}, 2_000
    assert_receive {:openai_socket, socket}, 2_000
    OpenAIStub.emit(socket, %{type: "session.updated"})
    %{ws: ws, socket: socket}
  end

  test "dictates through OpenAI with no ElevenLabs key", %{ws: ws, socket: socket} do
    ws = WsClient.send_json(ws, %{v: 1, type: "audio", data_b64: Base.encode64(<<0::size(960)-unit(8)>>)})
    ws = WsClient.send_json(ws, %{v: 1, type: "commit"})
    assert_receive {:openai_event, %{"type" => "input_audio_buffer.commit"}}, 2_000

    OpenAIStub.emit(socket, %{
      type: "conversation.item.input_audio_transcription.completed",
      item_id: "i1",
      transcript: "Make the sky blue."
    })

    {final, ws} = WsClient.await(ws, &match?(%{"type" => "transcript"}, &1))
    assert %{"kind" => "final", "text" => "Make the sky blue."} = final
    assert {%{"type" => "ended"}, _ws} = WsClient.await(ws, &match?(%{"type" => "ended"}, &1))
  end

  test "tells the browser the OpenAI account is spent and tries no other provider", %{ws: ws, socket: socket} do
    OpenAIStub.emit(socket, %{type: "error", error: %{code: "credit_balance_exhausted"}})
    {error, _ws} = WsClient.await(ws, &match?(%{"type" => "error"}, &1))
    assert error == %{"v" => 1, "type" => "error", "code" => "provider_quota", "message" => "OpenAI quota exhausted"}
  end

  defp token do
    target = %{"kind" => "build", "game_id" => "g1", "job_id" => "j1", "ticket" => "142", "creator_id" => "u1"}

    claims = %{
      scope: "dictate",
      sub: "u1",
      exp: System.os_time(:second) + 300,
      nonce: "openai-dictation",
      target: target
    }

    body = "vct1." <> Base.url_encode64(Jason.encode!(claims), padding: false)
    body <> "." <> Base.url_encode64(:crypto.mac(:hmac, :sha256, @token_secret, body), padding: false)
  end
end
