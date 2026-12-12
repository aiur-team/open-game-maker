defmodule OgmVoice.ExecutorSocket do
  @moduledoc """
  Uses the shared voice socket to receive microphone audio and stream creator transcripts.
  The conversation provider's replies stay off this socket. The browser plays replies from
  the actual Executor thread once a transcript receipt identifies the creator's message.
  """

  @behaviour WebSock

  alias OgmVoice.TranscriptDelivery
  alias VoiceConverse.{Events, Wire}
  alias VoiceConverse.Transport.WebSock.Socket

  # Match the transcript API's JavaScript string limit. A UTF-16 unit may take six bytes when escaped in JSON.
  @max_text_units 8_000
  @max_text_frame_bytes 6 * @max_text_units + 1_024

  @impl true
  defdelegate init(state), to: Socket

  @impl true
  def handle_in({payload, opcode} = frame, %{conversation_id: id} = state)
      when is_binary(id) and is_binary(payload) and byte_size(payload) <= @max_text_frame_bytes and
             opcode in [:text, [opcode: :text]] do
    case Wire.decode(payload) do
      {:ok, %{"type" => "text", "text" => text}} when is_binary(text) ->
        text = String.trim(text)

        if text != "" and byte_size(:unicode.characters_to_binary(text, :utf8, :utf16)) <= 2 * @max_text_units do
          TranscriptDelivery.submit_text(id, text)
          {:ok, state}
        else
          push(
            %{"type" => "error", "code" => "unsupported_frame", "message" => "Text must be 1 to 8000 characters."},
            state
          )
        end

      _other ->
        Socket.handle_in(frame, state)
    end
  end

  def handle_in(frame, state), do: Socket.handle_in(frame, state)

  @impl true
  defdelegate terminate(reason, state), to: Socket

  @impl true
  def handle_info({:executor_delivery, id, receipt}, %{conversation_id: id} = state) do
    push(Map.put(receipt, "type", "delivery"), state)
  end

  def handle_info({:executor_session_expired, id, message}, %{conversation_id: id} = state) do
    push(%{"type" => "error", "code" => "session_expired", "message" => message}, state)
  end

  def handle_info({:voice_conversation, _id, %kind{}}, state)
      when kind in [Events.AgentAudio, Events.AgentText, Events.AgentTextTiming, Events.Interruption],
      do: {:ok, state}

  def handle_info({:voice_conversation, _id, {:draft, _draft}}, state), do: {:ok, state}

  def handle_info({:voice_conversation_state, id, :listening}, %{conversation_id: id} = state),
    do: push(%{"type" => "state", "state" => "listening", "capabilities" => %{"text" => true}}, state)

  def handle_info({:voice_conversation_state, _id, status}, state) when status in [:speaking, :thinking],
    do: {:ok, state}

  def handle_info(message, state), do: Socket.handle_info(message, state)

  defp push(frame, state), do: {:push, {:text, Jason.encode!(Map.put(frame, "v", 1))}, state}
end
