defmodule OgmVoice.GameConversationSocket do
  @moduledoc "Streams microphone transcripts to the browser's authenticated private game conversation."

  @behaviour WebSock

  alias VoiceConverse.{Events, Wire}
  alias VoiceConverse.Transport.WebSock, as: PackageTransport
  alias VoiceConverse.Transport.WebSock.Socket

  @impl true
  defdelegate init(state), to: Socket

  @impl true
  defdelegate terminate(reason, state), to: Socket

  @impl true
  def handle_in({payload, opcode} = frame, state)
      when is_binary(payload) and opcode in [:text, [opcode: :text]] do
    if byte_size(payload) <= PackageTransport.max_frame_bytes() do
      case Wire.decode(payload) do
        {:ok, %{"type" => type}} when type in ["text", "confirm_draft", "discard_draft"] ->
          push(
            %{"type" => "error", "code" => "capability_unavailable", "message" => "Use the game conversation."},
            state
          )

        _other ->
          Socket.handle_in(frame, state)
      end
    else
      Socket.handle_in(frame, state)
    end
  end

  def handle_in(frame, state), do: Socket.handle_in(frame, state)

  @impl true
  def handle_info(
        {:voice_conversation, id, %Events.UserTranscript{text: text, final?: true}},
        %{conversation_id: id} = state
      ) do
    text = String.trim(text)

    if text in ["", "…", "..."] do
      {:ok, state}
    else
      # The provider's normalized user event does not carry an ID. Give each finalized
      # turn its own wire identity so the browser can deduplicate a repeated frame.
      turn_id = Base.url_encode64(:crypto.strong_rand_bytes(16), padding: false)
      push(%{"type" => "transcript", "kind" => "final", "text" => text, "turn_id" => turn_id}, state)
    end
  end

  def handle_info({:voice_conversation, _id, %kind{}}, state)
      when kind in [Events.AgentAudio, Events.AgentText, Events.AgentTextTiming, Events.Interruption],
      do: {:ok, state}

  def handle_info({:voice_conversation, _id, {:draft, _draft}}, state), do: {:ok, state}

  def handle_info({:voice_conversation_state, id, :listening}, %{conversation_id: id} = state),
    do: push(%{"type" => "state", "state" => "listening", "capabilities" => %{"text" => false}}, state)

  def handle_info({:voice_conversation_state, _id, status}, state) when status in [:speaking, :thinking],
    do: {:ok, state}

  def handle_info(message, state), do: Socket.handle_info(message, state)

  defp push(frame, state), do: {:push, {:text, Jason.encode!(Map.put(frame, "v", 1))}, state}
end
