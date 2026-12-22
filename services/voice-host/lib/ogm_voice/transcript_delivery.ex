defmodule OgmVoice.TranscriptDelivery do
  @moduledoc """
  Relays finalized voice turns to the API chat store without retaining audio or a
  second transcript in the voice host.

  Delivery is independent of the browser WebSocket subscriber. Each conversation
  has an ordered queue, and failed requests are retried with the same idempotency
  fields before the next turn is sent.
  """

  # ElevenLabs audio tags are spoken direction, never shown; plain bracketed words such as [bridge] stay.
  @voice_tag ~r/\[(?:(?:warm|curious|excited|sad|angry|sarcastic|surprised|soft|mischievous|annoyed|appalled|thoughtful|nervous|frustrated|calm|flat|playful|cheerful|bright|apologetic|amused|delighted|serious|sincere|hopeful|proud|relieved|impressed|intrigued|interested|enthusiastic|energetic|confident|kind|dramatic|emphatic|eager|patient|quiet|loud|sympathetic|empathetic|tender|joyful|gleeful|wistful|amazed|smug|teasing|determined|hesitant|exasperated|skeptical|pleased|focused|resigned)(?:ally|ly)?(?: tone)?|gentle|gently|happy|happily|friendly|encouraging|reassuring|upbeat|deadpan|satisfied|whispers?|whispering|laughs?(?: softly)?|laughing|chuckles?|chuckling|giggles?|giggling|sighs?|sighing|crying|shouts?|shouting|clears throat|short pause|long pause|pauses?|exhales(?: sharply)?|inhales(?: deeply)?|gasps?|hesitates?|stammers?|smiles?|smiling|grins?|grinning|snorts?)\]/i

  use GenServer

  require Logger

  alias OgmVoice.Target
  alias VoiceConverse.Events

  @default_retry_delays [250, 1_000, 3_000]

  def start_link(opts) do
    {name, opts} = Keyword.pop(opts, :name, __MODULE__)
    GenServer.start_link(__MODULE__, opts, name: name)
  end

  @spec watch(GenServer.server(), module(), String.t(), map()) :: :ok | {:error, term()}
  def watch(server \\ __MODULE__, instance, conversation_id, target) do
    GenServer.call(server, {:watch, instance, conversation_id, target, nil})
  end

  def watch_executor(instance, conversation_id, target, socket) do
    GenServer.call(__MODULE__, {:watch, instance, conversation_id, target, socket})
  end

  def submit_text(conversation_id, text), do: GenServer.cast(__MODULE__, {:creator_text, conversation_id, text})

  @impl true
  def init(opts) do
    {:ok, supervisor} = Task.Supervisor.start_link()

    state = %{
      api_url: opts |> Keyword.fetch!(:api_url) |> String.trim_trailing("/"),
      secret: Keyword.fetch!(opts, :secret),
      subscribe: Keyword.get(opts, :subscribe, &VoiceConverse.subscribe/3),
      request: Keyword.get(opts, :request, &request/3),
      supervisor: supervisor,
      requests: %{},
      retry_delays: Keyword.get(opts, :retry_delays, @default_retry_delays),
      conversations: %{}
    }

    {:ok, state}
  end

  @impl true
  def handle_call({:watch, _instance, conversation_id, target, socket}, _from, state)
      when is_map_key(state.conversations, conversation_id) do
    case state.conversations[conversation_id] do
      %{target: ^target} = conversation ->
        replay_receipts(conversation, conversation_id, socket)
        {:reply, :ok, put_conversation(state, conversation_id, %{conversation | socket: socket})}

      _other ->
        {:reply, {:error, :invalid_target}, state}
    end
  end

  def handle_call({:watch, instance, conversation_id, target, socket}, _from, state) do
    with true <- valid_conversation_id?(conversation_id),
         {:ok, _target_key} <- Target.key(target),
         :ok <- state.subscribe.(instance, conversation_id, self()) do
      conversation = %{
        target: target,
        socket: socket,
        last_receipt: nil,
        first_receipt: nil,
        user_sequence: 0,
        queue: :queue.new(),
        delivering?: false,
        ended?: false,
        terminal_error: nil,
        ready?: target["kind"] != "edit" or not is_nil(target["job_id"]),
        pending_agent: []
      }

      {:reply, :ok, put_in(state.conversations[conversation_id], conversation)}
    else
      false -> {:reply, {:error, :invalid_conversation_id}, state}
      :error -> {:reply, {:error, :invalid_target}, state}
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  @impl true
  def handle_cast({:creator_text, conversation_id, text}, state) do
    {:noreply, enqueue_creator(state, conversation_id, text, "text")}
  end

  @impl true
  def handle_info(
        {:voice_conversation, conversation_id, %{__struct__: Events.UserTranscript, text: text, final?: true}},
        state
      )
      when is_binary(text) do
    {:noreply, enqueue_creator(state, conversation_id, text, nil)}
  end

  def handle_info(
        {:voice_conversation, conversation_id,
         %{__struct__: Events.AgentText, turn_id: turn_id, text: text, final?: true}},
        state
      )
      when is_binary(text) do
    text =
      Regex.replace(@voice_tag, text, "")
      |> then(&Regex.replace(~r/\s+([.,!?])/, &1, "\\1"))
      |> String.trim()

    case state.conversations do
      # A reply interrupted before its first word is only an ellipsis.
      _conversations when text in ["", "…", "..."] ->
        {:noreply, state}

      %{^conversation_id => %{target: %{"kind" => "executor"}}} ->
        {:noreply, state}

      %{^conversation_id => conversation} ->
        payload = %{
          "actor" => "agent",
          "conversation_id" => conversation_id,
          "target" => conversation.target,
          "text" => text,
          "turn_id" => normalize_turn_id(turn_id)
        }

        if not conversation.ready? do
          conversation = %{conversation | pending_agent: conversation.pending_agent ++ [payload]}
          {:noreply, put_conversation(state, conversation_id, conversation)}
        else
          {:noreply, enqueue(state, conversation_id, payload)}
        end

      _other ->
        {:noreply, state}
    end
  end

  def handle_info({:deliver, conversation_id}, state) do
    case state.conversations do
      %{^conversation_id => conversation} -> deliver(conversation_id, conversation, state)
      _other -> {:noreply, state}
    end
  end

  def handle_info({ref, result}, state) when is_map_key(state.requests, ref) do
    Process.demonitor(ref, [:flush])
    finish_request(ref, result, state)
  end

  def handle_info({:DOWN, ref, :process, _pid, _reason}, state) when is_map_key(state.requests, ref),
    do: finish_request(ref, :error, state)

  def handle_info({:voice_conversation, conversation_id, {:ended, _reason}}, state) do
    case state.conversations do
      %{^conversation_id => conversation} ->
        if not conversation.delivering? and :queue.is_empty(conversation.queue) do
          {:noreply, %{state | conversations: Map.delete(state.conversations, conversation_id)}}
        else
          {:noreply, put_conversation(state, conversation_id, %{conversation | ended?: true})}
        end

      _other ->
        {:noreply, state}
    end
  end

  def handle_info({:voice_conversation, _conversation_id, _event}, state), do: {:noreply, state}
  def handle_info(_message, state), do: {:noreply, state}

  defp enqueue_creator(state, conversation_id, text, input) do
    case {String.trim(text), state.conversations} do
      {empty, _conversations} when empty == "" or (is_nil(input) and empty in ["…", "..."]) ->
        state

      {_text, %{^conversation_id => %{ended?: false, terminal_error: nil} = conversation}} ->
        sequence = conversation.user_sequence + 1

        payload = %{
          "actor" => "creator",
          "conversation_id" => conversation_id,
          "target" => conversation.target,
          "text" => text,
          "turn_id" => "user-#{sequence}"
        }

        conversation = %{conversation | user_sequence: sequence}
        state |> put_conversation(conversation_id, conversation) |> enqueue(conversation_id, payload, input)

      _other ->
        state
    end
  end

  defp enqueue(state, conversation_id, payload, input \\ nil) do
    conversation = Map.fetch!(state.conversations, conversation_id)
    item = %{payload: payload, retry_delays: state.retry_delays, input: input}
    queue = :queue.in(item, conversation.queue)
    start_delivery? = not conversation.delivering?
    state = put_conversation(state, conversation_id, %{conversation | queue: queue, delivering?: true})

    if start_delivery?, do: send(self(), {:deliver, conversation_id})
    state
  end

  defp deliver(conversation_id, conversation, state) do
    case :queue.out(conversation.queue) do
      {:empty, _queue} ->
        if conversation.ended? do
          {:noreply, %{state | conversations: Map.delete(state.conversations, conversation_id)}}
        else
          {:noreply, put_conversation(state, conversation_id, %{conversation | delivering?: false})}
        end

      {{:value, item}, remaining} ->
        url = state.api_url <> "/internal/voice/transcript"
        %{request: request, secret: secret} = state

        task =
          Task.Supervisor.async_nolink(state.supervisor, fn -> perform_request(request, secret, url, item.payload) end)

        state = put_in(state.requests[task.ref], {conversation_id, item})
        {:noreply, put_conversation(state, conversation_id, %{conversation | queue: remaining})}
    end
  end

  defp finish_request(ref, result, state) do
    {{conversation_id, item}, requests} = Map.pop!(state.requests, ref)
    state = %{state | requests: requests}
    conversation = Map.fetch!(state.conversations, conversation_id)

    case delivery_result(result, conversation.target) do
      {:ok, receipt} ->
        conversation = notify_socket(conversation, conversation_id, item, receipt)
        conversation = admit_agent_greeting(conversation, item.payload, state.retry_delays)
        send(self(), {:deliver, conversation_id})
        {:noreply, put_conversation(state, conversation_id, conversation)}

      {:terminal, message} ->
        notify_expiration(conversation.socket, conversation_id, message)
        deliver(conversation_id, %{conversation | terminal_error: message, queue: :queue.new()}, state)

      _failure ->
        retry_or_drop(conversation_id, conversation, item, state)
    end
  end

  defp admit_agent_greeting(%{ready?: false} = conversation, %{"actor" => "creator"}, retry_delays) do
    queue =
      Enum.reduce(Enum.reverse(conversation.pending_agent), conversation.queue, fn payload, queue ->
        :queue.in_r(%{payload: payload, retry_delays: retry_delays, input: nil}, queue)
      end)

    %{conversation | queue: queue, ready?: true, pending_agent: []}
  end

  defp admit_agent_greeting(conversation, _payload, _retry_delays), do: conversation

  defp retry_or_drop(conversation_id, conversation, item, state) do
    case item.retry_delays do
      [delay | retry_delays] ->
        queue = :queue.in_r(%{item | retry_delays: retry_delays}, conversation.queue)
        Process.send_after(self(), {:deliver, conversation_id}, delay)
        {:noreply, put_conversation(state, conversation_id, %{conversation | queue: queue})}

      [] ->
        Logger.warning("voice transcript delivery exhausted retries")
        conversation = notify_socket(conversation, conversation_id, item, %{"status" => "failed"})
        send(self(), {:deliver, conversation_id})
        {:noreply, put_conversation(state, conversation_id, conversation)}
    end
  end

  defp request(url, secret, payload) do
    headers = [
      {~c"content-type", ~c"application/json"},
      {~c"x-ogm-internal", String.to_charlist(secret || "")}
    ]

    request = {String.to_charlist(url), headers, ~c"application/json", Jason.encode!(payload)}

    timeout = if get_in(payload, ["target", "kind"]) == "executor", do: 12_000, else: 3_000

    case :httpc.request(:post, request, [timeout: timeout, connect_timeout: 1_000], body_format: :binary) do
      {:ok, {{_http_version, status, _reason}, _headers, body}} -> {:ok, status, body}
      {:error, reason} -> {:error, reason}
    end
  end

  defp delivery_result({:ok, status, body}, %{"kind" => "executor"}) when status in 200..299 do
    with {:ok, %{"executor_delivery" => %{"status" => delivery, "message_id" => id, "pointed" => pointed} = receipt}} <-
           Jason.decode(body),
         true <- delivery in ["queued", "delivered"] and is_binary(id) and is_boolean(pointed) do
      {:ok, Map.take(receipt, ["status", "message_id", "message_pos", "request_id", "turn_marker", "pointed"])}
    else
      _invalid -> :error
    end
  end

  # The API's explicit error code identifies when the call must end.
  defp delivery_result({:ok, status, body}, %{"kind" => "executor"})
       when status in [403, 404, 409] and is_binary(body) do
    case {status, Jason.decode(body)} do
      {403, {:ok, %{"error" => "voice_access_revoked"}}} ->
        {:terminal, "Access to this voice session was revoked."}

      {404, {:ok, %{"error" => "voice_target_not_found"}}} ->
        {:terminal, "The voice session expired. Start another call."}

      {409, {:ok, %{"error" => "executor_unavailable"}}} ->
        {:terminal, "The Executor cannot accept voice messages right now. Try again later."}

      _other ->
        :error
    end
  end

  defp delivery_result(_reply, %{"kind" => "executor"}), do: :error
  defp delivery_result({:ok, status, _body}, _target) when status in 200..299, do: {:ok, nil}
  defp delivery_result({:ok, status}, _target) when status in 200..299, do: {:ok, nil}
  defp delivery_result(_failure, _target), do: :error

  defp notify_socket(%{socket: socket} = conversation, conversation_id, item, receipt)
       when is_pid(socket) and is_map(receipt) do
    receipt = Map.put(receipt, "draft_id", item.payload["turn_id"])
    receipt = if item.input, do: Map.put(receipt, "input", item.input), else: receipt
    send(socket, {:executor_delivery, conversation_id, receipt})
    first_receipt = conversation.first_receipt || if(receipt["status"] != "failed", do: receipt)
    %{conversation | last_receipt: receipt, first_receipt: first_receipt}
  end

  defp notify_socket(conversation, _conversation_id, _item, _receipt), do: conversation

  defp notify_expiration(socket, conversation_id, message) when is_pid(socket),
    do: send(socket, {:executor_session_expired, conversation_id, message})

  defp notify_expiration(_socket, _conversation_id, _message), do: :ok

  defp replay_receipts(%{terminal_error: message}, conversation_id, socket) when is_binary(message),
    do: notify_expiration(socket, conversation_id, message)

  defp replay_receipts(conversation, conversation_id, socket) when is_pid(socket) do
    for receipt <- Enum.uniq([conversation.first_receipt, conversation.last_receipt]),
        is_map(receipt),
        do: send(socket, {:executor_delivery, conversation_id, receipt})
  end

  defp replay_receipts(_conversation, _conversation_id, _socket), do: :ok

  defp perform_request(request, secret, url, payload) do
    request.(url, secret.(), payload)
  rescue
    _error -> {:error, :request_failed}
  catch
    _kind, _reason -> {:error, :request_failed}
  end

  defp put_conversation(state, conversation_id, conversation),
    do: put_in(state.conversations[conversation_id], conversation)

  defp valid_conversation_id?(conversation_id),
    do: is_binary(conversation_id) and byte_size(conversation_id) in 1..128

  defp normalize_turn_id(turn_id) when is_binary(turn_id) and byte_size(turn_id) in 1..128, do: turn_id
  defp normalize_turn_id(turn_id), do: turn_id |> inspect(limit: 10, printable_limit: 64) |> String.slice(0, 128)
end
