defmodule OgmVoice.OpenAITranscriber do
  @moduledoc """
  One streaming OpenAI realtime transcription session behind `VoiceTranscribe.Transcriber`.

  Protocol: https://developers.openai.com/api/docs/guides/realtime-transcription

  A dictation is one turn: the browser commits once, on release, so every transcript before the
  commit is partial and the one completed transcript ends the session. The process owns its own
  connection because OpenAI can refuse a spent account with an HTTP 429 instead of the WebSocket
  upgrade, and `VoiceTranscribe.Scribe.MintTransport` drops that answer.

  The key is read inside the connect step and never kept. Provider messages are not forwarded: they
  can quote part of the key.
  """
  use GenServer

  @behaviour VoiceTranscribe.Transcriber

  alias VoiceConverse.Provider.OpenAIRealtime.PCM

  @url "wss://api.openai.com/v1/realtime?intent=transcription"
  @model "gpt-live-transcribe"
  @connect_timeout_ms 5_000
  @ready_timeout_ms 10_000
  @final_timeout_ms 10_000
  @max_backlog_bytes 426_668

  # https://developers.openai.com/api/docs/guides/error-codes
  @quota_codes ~w(
    insufficient_quota credit_balance_exhausted organization_spend_limit_exceeded project_spend_limit_exceeded
    api_key_spend_limit_exceeded organization_usage_limit_exceeded
  )
  # Names from an error's body, or the status of a refused upgrade.
  @auth_codes ["invalid_api_key", 401]
  @rate_codes ["rate_limit_exceeded", "slow_down", 429]

  @impl VoiceTranscribe.Transcriber
  def start(opts) do
    if key(Keyword.fetch!(opts, :api_key_fun)), do: GenServer.start(__MODULE__, opts), else: {:error, :unconfigured}
  end

  @impl VoiceTranscribe.Transcriber
  def push(server, audio_base64), do: GenServer.cast(server, {:push, audio_base64})

  @impl VoiceTranscribe.Transcriber
  def commit(server), do: GenServer.cast(server, :commit)

  @impl VoiceTranscribe.Transcriber
  def stop(server), do: GenServer.cast(server, :stop)

  @impl true
  def init(opts) do
    Process.flag(:sensitive, true)
    owner = Keyword.fetch!(opts, :owner)
    Process.monitor(owner)

    state = %{
      owner: owner,
      final_timeout_ms: Keyword.get(opts, :final_timeout_ms, @final_timeout_ms),
      conn: nil,
      ref: nil,
      websocket: nil,
      status: nil,
      headers: [],
      body: "",
      ready?: false,
      committed?: false,
      backlog: [],
      backlog_bytes: 0,
      tail: <<>>,
      text: ""
    }

    {:ok, state, {:continue, {:connect, Keyword.get(opts, :url, @url), Keyword.fetch!(opts, :api_key_fun)}}}
  end

  @impl true
  def handle_continue({:connect, url, api_key_fun}, state) do
    uri = URI.parse(url)
    {http, ws} = if uri.scheme == "wss", do: {:https, :wss}, else: {:http, :ws}
    opts = [protocols: [:http1], transport_opts: [timeout: @connect_timeout_ms]]
    headers = [{"authorization", "Bearer #{key(api_key_fun)}"}]

    with {:ok, conn} <- Mint.HTTP.connect(http, uri.host, uri.port, opts),
         {:ok, conn, ref} <- Mint.WebSocket.upgrade(ws, conn, "#{uri.path}?#{uri.query}", headers) do
      Process.send_after(self(), :ready_deadline, @ready_timeout_ms)
      {:noreply, %{state | conn: conn, ref: ref}}
    else
      # The reason is dropped: it can carry the request, and the request carries the key.
      _error -> connection_failed(state)
    end
  end

  @impl true
  def handle_cast({:push, _audio}, %{committed?: true} = state), do: {:noreply, state}
  def handle_cast({:push, audio}, %{ready?: true} = state), do: append(state, audio)

  def handle_cast({:push, audio}, state) do
    bytes = state.backlog_bytes + byte_size(audio)

    if bytes > @max_backlog_bytes,
      do: connection_failed(state),
      else: {:noreply, %{state | backlog: [audio | state.backlog], backlog_bytes: bytes}}
  end

  def handle_cast(:commit, %{committed?: true} = state), do: {:noreply, state}
  def handle_cast(:commit, %{ready?: true} = state), do: send_commit(%{state | committed?: true})
  def handle_cast(:commit, %{backlog: []} = state), do: finish(state)
  def handle_cast(:commit, state), do: {:noreply, %{state | committed?: true}}

  def handle_cast(:stop, state), do: {:stop, :normal, state}

  @impl true
  def handle_info(:ready_deadline, %{ready?: false} = state), do: connection_failed(state)
  def handle_info(:ready_deadline, state), do: {:noreply, state}

  def handle_info(:final_deadline, state),
    do: fail(state, :provider_error, "OpenAI did not finish the transcript in time")

  def handle_info({:DOWN, _ref, :process, owner, _reason}, %{owner: owner} = state), do: {:stop, :normal, state}

  def handle_info(message, %{conn: conn} = state) when conn != nil do
    case Mint.WebSocket.stream(conn, message) do
      {:ok, conn, responses} -> each(responses, %{state | conn: conn}, &response/2)
      :unknown -> {:noreply, state}
      # What arrived before the drop can still name the error or finish the transcript.
      {:error, conn, _reason, responses} -> dropped(each(responses, %{state | conn: conn}, &response/2))
    end
  end

  def handle_info(_message, state), do: {:noreply, state}

  @impl true
  def terminate(_reason, %{conn: nil}), do: :ok
  def terminate(_reason, state), do: Mint.HTTP.close(state.conn)

  # A crash report prints the state and the last message, and both can hold what was said.
  @impl true
  def format_status(status), do: Map.new(status, fn {name, _value} -> {name, :redacted} end)

  defp response({:status, _ref, status}, state), do: {:noreply, %{state | status: status}}
  defp response({:headers, _ref, headers}, state), do: {:noreply, %{state | headers: headers}}

  # Until the upgrade is done, data is either an early frame or the body of a refusal.
  defp response({:data, _ref, data}, %{websocket: nil} = state), do: {:noreply, %{state | body: state.body <> data}}
  defp response({:data, _ref, data}, state), do: decode(state, data)

  defp response({:done, ref}, %{status: 101, websocket: nil} = state) do
    with {:ok, conn, websocket} <- Mint.WebSocket.new(state.conn, ref, state.status, state.headers),
         {:noreply, state} <- transmit(%{state | conn: conn, websocket: websocket}, session_update()) do
      decode(%{state | body: ""}, state.body)
    else
      {:error, conn, _reason} -> connection_failed(%{state | conn: conn})
      stopped -> stopped
    end
  end

  defp response({:done, _ref}, %{websocket: nil} = state) do
    case Jason.decode(state.body) do
      {:ok, %{"error" => error}} -> provider_failed(state, error_names(error) ++ [state.status])
      _other -> provider_failed(state, [state.status])
    end
  end

  defp response({:error, _ref, _reason}, state), do: connection_failed(state)
  defp response(_response, state), do: {:noreply, state}

  defp decode(state, data) do
    case Mint.WebSocket.decode(state.websocket, data) do
      {:ok, websocket, frames} -> each(frames, %{state | websocket: websocket}, &frame/2)
      {:error, websocket, _reason} -> connection_failed(%{state | websocket: websocket})
    end
  end

  defp frame({:text, text}, state) do
    case Jason.decode(text) do
      {:ok, %{"type" => type} = event} -> event(type, event, state)
      _other -> {:noreply, state}
    end
  end

  defp frame({:ping, data}, state), do: send_frame(state, {:pong, data})
  defp frame({:close, _code, _reason}, state), do: connection_failed(state)
  defp frame(_frame, state), do: {:noreply, state}

  defp event("session.updated", _event, %{ready?: false} = state) do
    backlog = Enum.reverse(state.backlog)

    with {:noreply, state} <- each(backlog, %{state | ready?: true, backlog: []}, &append(&2, &1)) do
      if state.committed?, do: send_commit(state), else: {:noreply, state}
    end
  end

  defp event("conversation.item.input_audio_transcription.delta", %{"delta" => delta}, state) when is_binary(delta) do
    text = state.text <> delta
    send(state.owner, {:voice_transcript, :partial, text})
    {:noreply, %{state | text: text}}
  end

  defp event("conversation.item.input_audio_transcription.completed", %{"transcript" => text}, state)
       when is_binary(text) do
    send(state.owner, {:voice_transcript, :final, text})
    finish(state)
  end

  defp event(type, event, state) when type in ["error", "conversation.item.input_audio_transcription.failed"],
    do: provider_failed(state, error_names(event["error"]))

  defp event(_type, _event, state), do: {:noreply, state}

  defp session_update do
    %{
      type: "session.update",
      session: %{
        type: "transcription",
        audio: %{
          input: %{
            format: %{type: "audio/pcm", rate: 24_000},
            transcription: %{model: @model},
            turn_detection: nil
          }
        }
      }
    }
  end

  # The browser captures 16 kHz PCM16; OpenAI takes 24 kHz.
  defp append(state, audio) do
    case PCM.convert(audio, state.tail) do
      {:ok, "", tail} -> {:noreply, %{state | tail: tail}}
      {:ok, audio, tail} -> transmit(%{state | tail: tail}, %{type: "input_audio_buffer.append", audio: audio})
      {:error, :invalid_audio} -> fail(state, :provider_error, "Speech-to-text failed")
    end
  end

  defp send_commit(state) do
    Process.send_after(self(), :final_deadline, state.final_timeout_ms)
    transmit(state, %{type: "input_audio_buffer.commit"})
  end

  defp transmit(state, event), do: send_frame(state, {:text, Jason.encode!(event)})

  defp send_frame(state, frame) do
    with {:ok, websocket, data} <- Mint.WebSocket.encode(state.websocket, frame),
         {:ok, conn} <- Mint.WebSocket.stream_request_body(state.conn, state.ref, data) do
      {:noreply, %{state | conn: conn, websocket: websocket}}
    else
      _error -> connection_failed(state)
    end
  end

  # Runs each item until one stops the session.
  defp each(items, state, fun) do
    Enum.reduce_while(items, {:noreply, state}, fn item, {:noreply, state} ->
      case fun.(item, state) do
        {:noreply, _state} = next -> {:cont, next}
        stopped -> {:halt, stopped}
      end
    end)
  end

  # `code` can be null while `type` still names the cause.
  defp error_names(%{} = error), do: [error["code"], error["type"]]
  defp error_names(_error), do: []

  defp provider_failed(state, names) do
    cond do
      Enum.any?(names, &(&1 in @quota_codes)) -> fail(state, :provider_quota, "OpenAI quota exhausted")
      Enum.any?(names, &(&1 in @auth_codes)) -> fail(state, :provider_auth, "OpenAI rejected the API key")
      Enum.any?(names, &(&1 in @rate_codes)) -> fail(state, :provider_error, "OpenAI rate limit reached")
      true -> fail(state, :provider_error, "Speech-to-text failed")
    end
  end

  defp dropped({:noreply, state}), do: connection_failed(state)
  defp dropped(stopped), do: stopped

  defp connection_failed(state), do: fail(state, :provider_error, "Speech-to-text connection failed")

  defp fail(state, code, message) do
    send(state.owner, {:voice_error, %{code: code, message: message}})
    finish(state)
  end

  defp finish(state) do
    send(state.owner, {:voice_closed})
    {:stop, :normal, state}
  end

  defp key(api_key_fun) do
    case String.trim(api_key_fun.() || "") do
      "" -> nil
      key -> key
    end
  end
end
