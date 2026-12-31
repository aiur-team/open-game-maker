defmodule OgmVoice.OpenAITranscriberTest do
  use ExUnit.Case, async: true

  alias OgmVoice.OpenAITranscriber
  alias OgmVoice.Test.OpenAIStub

  @key "sk-test-openai-key"
  @transcription "conversation.item.input_audio_transcription"

  defp start!(stub_opts \\ [], opts \\ []) do
    url = OpenAIStub.start!(self(), stub_opts)
    {:ok, session} = OpenAITranscriber.start([owner: self(), api_key_fun: fn -> @key end, url: url] ++ opts)
    Process.monitor(session)
    session
  end

  defp ready!(opts \\ []) do
    session = start!([], opts)
    assert_receive {:openai_socket, socket}, 2_000
    assert_receive {:openai_event, %{"type" => "session.update"}}, 2_000
    OpenAIStub.emit(socket, %{type: "session.updated"})
    {session, socket}
  end

  defp pcm(samples), do: Base.encode64(for sample <- samples, into: <<>>, do: <<sample::little-signed-16>>)

  test "opens a transcription session with the key in a header and the documented settings" do
    start!()

    assert_receive {:openai_upgrade, "/v1/realtime?intent=transcription", ["Bearer " <> @key]}, 2_000

    assert_receive {:openai_event, event}, 2_000

    assert event == %{
             "type" => "session.update",
             "session" => %{
               "type" => "transcription",
               "audio" => %{
                 "input" => %{
                   "format" => %{"type" => "audio/pcm", "rate" => 24_000},
                   "transcription" => %{"model" => "gpt-live-transcribe"},
                   "turn_detection" => nil
                 }
               }
             }
           }
  end

  test "sends 24 kHz audio, accumulates partial text and ends on the completed transcript" do
    {session, socket} = ready!()

    # 15 pairs at 16 kHz are 45 samples at 24 kHz; the 31st sample waits for its neighbor in the next chunk.
    OpenAITranscriber.push(session, pcm(List.duplicate(1_000, 31)))
    assert_receive {:openai_event, %{"type" => "input_audio_buffer.append", "audio" => audio}}, 2_000
    assert audio == pcm(List.duplicate(1_000, 45))

    OpenAIStub.emit(socket, %{type: "#{@transcription}.delta", item_id: "i1", delta: "Make the"})
    assert_receive {:voice_transcript, :partial, "Make the"}, 2_000
    OpenAIStub.emit(socket, %{type: "#{@transcription}.delta", item_id: "i1", delta: " sky"})
    assert_receive {:voice_transcript, :partial, "Make the sky"}, 2_000

    OpenAITranscriber.commit(session)
    OpenAITranscriber.commit(session)
    assert_receive {:openai_event, %{"type" => "input_audio_buffer.commit"}}, 2_000

    OpenAIStub.emit(socket, %{type: "#{@transcription}.completed", item_id: "i1", transcript: "Make the sky blue."})
    assert_receive {:voice_transcript, :final, "Make the sky blue."}, 2_000
    assert_receive {:voice_closed}, 2_000
    assert_receive {:DOWN, _ref, :process, ^session, :normal}, 2_000
    refute_received {:openai_event, %{"type" => "input_audio_buffer.commit"}}
    refute_received {:voice_error, _error}
  end

  test "speech captured and released before the session is ready is still transcribed, in order" do
    session = start!()
    assert_receive {:openai_socket, socket}, 2_000
    OpenAITranscriber.push(session, pcm([1, 1, 1, 1]))
    OpenAITranscriber.push(session, pcm([2, 2, 2, 2]))
    OpenAITranscriber.commit(session)
    assert_receive {:openai_event, %{"type" => "session.update"}}, 2_000
    refute_receive {:openai_event, _event}, 50

    OpenAIStub.emit(socket, %{type: "session.updated"})
    assert_receive {:openai_event, %{"type" => "input_audio_buffer.append"} = first}, 2_000
    assert_receive {:openai_event, %{"type" => "input_audio_buffer.append"} = second}, 2_000
    assert_receive {:openai_event, %{"type" => "input_audio_buffer.commit"}}, 2_000
    assert <<1::little-signed-16, _::binary>> = Base.decode64!(first["audio"])
    # The sample left over from the first chunk leads the second one.
    assert <<1::little-signed-16, 1::little-signed-16, _::binary>> = Base.decode64!(second["audio"])
  end

  for code <- ~w(credit_balance_exhausted project_spend_limit_exceeded insufficient_quota) do
    test "names an exhausted account, not a generic failure: #{code}" do
      {_session, socket} = ready!()
      OpenAIStub.emit(socket, %{type: "error", error: %{code: unquote(code), message: "billing"}})
      assert_receive {:voice_error, %{code: :provider_quota, message: "OpenAI quota exhausted"}}, 2_000
      assert_receive {:voice_closed}, 2_000
    end
  end

  test "names an exhausted account when OpenAI refuses the upgrade" do
    start!(refuse: {429, %{error: %{code: "credit_balance_exhausted", type: "insufficient_quota"}}})
    assert_receive {:voice_error, %{code: :provider_quota, message: "OpenAI quota exhausted"}}, 2_000
  end

  test "names a rejected key and never repeats the provider's text, which quotes the key" do
    start!(refuse: {401, %{error: %{code: "invalid_api_key", message: "Incorrect API key provided: #{@key}"}}})
    assert_receive {:voice_error, %{code: :provider_auth, message: message}}, 2_000
    assert message == "OpenAI rejected the API key"
  end

  test "a refusal without an error code falls back to its status" do
    start!(refuse: {429, %{}})
    assert_receive {:voice_error, %{code: :provider_error, message: "OpenAI rate limit reached"}}, 2_000
  end

  test "reads the cause from the type or the status when the code does not name it" do
    {_session, socket} = ready!()
    OpenAIStub.emit(socket, %{type: "error", error: %{code: nil, type: "insufficient_quota"}})
    assert_receive {:voice_error, %{code: :provider_quota}}, 2_000

    start!(refuse: {401, %{error: %{code: "some_new_code", type: "invalid_request_error"}}})
    assert_receive {:voice_error, %{code: :provider_auth}}, 2_000
  end

  test "an error of an unknown shape is still reported" do
    for error <- ["went wrong", nil, []] do
      {_session, socket} = ready!()
      OpenAIStub.emit(socket, %{type: "error", error: error})
      assert_receive {:voice_error, %{code: :provider_error, message: "Speech-to-text failed"}}, 2_000
      assert_receive {:voice_closed}, 2_000
    end
  end

  test "a crash logs neither the key nor what was said" do
    {session, socket} = ready!()
    OpenAIStub.emit(socket, %{type: "#{@transcription}.delta", item_id: "i1", delta: "spoken words"})
    assert_receive {:voice_transcript, :partial, "spoken words"}, 2_000

    log =
      ExUnit.CaptureLog.capture_log(fn ->
        catch_exit(GenServer.call(session, :unknown))
        assert_receive {:DOWN, _ref, :process, ^session, _reason}, 2_000
      end)

    assert log =~ "OpenAITranscriber"
    refute log =~ "spoken words"
    refute log =~ @key
  end

  test "reports a failed transcription, a dropped connection and a transcript that never settles" do
    {_session, socket} = ready!()
    OpenAIStub.emit(socket, %{type: "#{@transcription}.failed", item_id: "i1", error: %{code: "audio_unintelligible"}})
    assert_receive {:voice_error, %{code: :provider_error, message: "Speech-to-text failed"}}, 2_000

    {_session, socket} = ready!()
    OpenAIStub.emit(socket, :close)
    assert_receive {:voice_error, %{code: :provider_error, message: "Speech-to-text connection failed"}}, 2_000

    {session, _socket} = ready!(final_timeout_ms: 20)
    OpenAITranscriber.push(session, pcm([1, 2, 3]))
    OpenAITranscriber.commit(session)
    assert_receive {:voice_error, %{message: "OpenAI did not finish the transcript in time"}}, 2_000
  end

  test "stop closes the paid session without a commit or a message" do
    {session, _socket} = ready!()
    OpenAITranscriber.stop(session)
    assert_receive {:DOWN, _ref, :process, ^session, :normal}, 2_000
    refute_received {:openai_event, %{"type" => "input_audio_buffer.commit"}}
    refute_received {:voice_closed}
  end

  test "the session ends with the browser socket that owns it" do
    url = OpenAIStub.start!(self())
    owner = spawn(fn -> Process.sleep(:infinity) end)
    {:ok, session} = OpenAITranscriber.start(owner: owner, api_key_fun: fn -> @key end, url: url)
    ref = Process.monitor(session)
    Process.exit(owner, :kill)
    assert_receive {:DOWN, ^ref, :process, ^session, :normal}, 2_000
  end

  test "reports :unconfigured without a key instead of opening a socket" do
    url = OpenAIStub.start!(self())

    for key <- [nil, "", " "] do
      assert {:error, :unconfigured} = OpenAITranscriber.start(owner: self(), api_key_fun: fn -> key end, url: url)
    end

    refute_receive {:openai_upgrade, _path, _headers}, 50
  end
end
