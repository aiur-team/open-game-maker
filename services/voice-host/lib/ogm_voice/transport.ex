defmodule OgmVoice.Transport do
  @moduledoc """
  The browser WebSocket: `VoiceConverse.Transport.WebSock`'s socket with two host hooks.

    * `start` is refused unless the target's `creator_id` is the token's subject, so a token the
      API minted for one creator cannot open another creator's target.
    * `confirm_draft` registers the socket with `OgmVoice.Delivery` first, so the API's answer
      reaches the browser as a `delivery` frame.

  The package verifies the token (scope `"converse"`) and closes with `4401` when it is missing or
  bad. The token is never logged or kept.
  """
  @behaviour Plug

  require Logger

  alias OgmVoice.{Delivery, Target, TranscriptDelivery}
  alias OgmVoice.{ExecutorSocket, GameConversationSocket}
  alias VoiceConverse.Ports
  alias VoiceConverse.Transport.WebSock, as: PackageTransport
  @max_token_bytes 8_192

  @impl true
  def init(opts), do: opts

  @impl true
  def call(%{method: "GET"} = conn, opts) do
    conn = Plug.Conn.fetch_query_params(conn)

    if conn.query_params["mode"] == "dictate" do
      upgrade_dictation(conn, opts)
    else
      upgrade_conversation(conn, opts)
    end
  end

  def call(conn, _opts), do: Plug.Conn.send_resp(conn, 404, "not found")

  defp upgrade_conversation(conn, opts) do
    claims = claims(conn, opts, "converse")

    if claims && admit(opts) == {:error, :draining} do
      draining(conn)
    else
      api = if claims, do: api(opts[:instance], claims), else: %{}
      state = PackageTransport.socket_state(Keyword.put(opts, :api, api), not is_nil(claims))

      socket = conversation_socket(claims)

      WebSockAdapter.upgrade(conn, socket, state,
        max_frame_size: PackageTransport.max_frame_bytes(),
        max_fragmented_message_size: PackageTransport.max_frame_bytes()
      )
    end
  end

  defp conversation_socket(%{target: %{"kind" => "executor"}}), do: ExecutorSocket
  defp conversation_socket(%{target: %{"kind" => "game_conversation"}}), do: GameConversationSocket
  defp conversation_socket(_claims), do: PackageTransport.Socket

  # An authorized socket is counted while it lives; a draining host refuses it before the upgrade so
  # the browser sees a failed connect, not a call that a restart would cut (#2285).
  defp admit(opts) do
    case Keyword.get(opts, :sessions) do
      nil -> :ok
      sessions -> OgmVoice.Sessions.admit(sessions, self())
    end
  end

  defp draining(conn), do: Plug.Conn.send_resp(conn, 503, "draining")

  defp upgrade_dictation(conn, opts) do
    with %{nonce: nonce, subject: subject, target: target} <- claims(conn, opts, "dictate"),
         ^subject <- Target.creator(target),
         dictation when is_list(dictation) <- Keyword.get(opts, :dictation),
         transcriber when is_atom(transcriber) <- Keyword.get(dictation, :transcriber),
         :ok <- admit(opts) do
      state = %{
        nonce: nonce,
        leases: Keyword.get(dictation, :leases, OgmVoice.DictationLeases),
        transcriber: transcriber,
        transcriber_opts: Keyword.get(dictation, :transcriber_opts, [])
      }

      WebSockAdapter.upgrade(conn, OgmVoice.DictationSocket, state,
        max_frame_size: PackageTransport.max_frame_bytes(),
        max_fragmented_message_size: PackageTransport.max_frame_bytes()
      )
    else
      {:error, :draining} ->
        draining(conn)

      _unauthorized ->
        Logger.warning("dictation socket admission rejected")
        upgrade_unauthorized(conn, opts)
    end
  end

  defp upgrade_unauthorized(conn, opts) do
    state = PackageTransport.socket_state(opts, false)

    WebSockAdapter.upgrade(conn, PackageTransport.Socket, state,
      max_frame_size: PackageTransport.max_frame_bytes(),
      max_fragmented_message_size: PackageTransport.max_frame_bytes()
    )
  end

  defp api(instance, %{subject: subject, target: authorized_target}) do
    %{
      start_session: fn instance, target ->
        if target == authorized_target and Target.creator(target) == subject do
          start_session(instance, target)
        else
          {:error, :forbidden}
        end
      end,
      confirm_draft: fn conversation_id, draft_id, edited_text ->
        confirm_draft(authorized_target, instance, conversation_id, draft_id, edited_text)
      end
    }
  end

  defp start_session(instance, %{"kind" => "executor", "session_id" => id} = target) when is_binary(id) do
    opts = [allowed_tools: [], client_session_key: id, client: self()]
    start_session(instance, target, opts, &TranscriptDelivery.watch_executor(&1, &2, &3, self()))
  end

  defp start_session(_instance, %{"kind" => "executor"}), do: {:error, :forbidden}

  defp start_session(instance, %{"kind" => "game_conversation", "session_id" => id} = target) when is_binary(id) do
    # The authenticated browser sends completed turns to its private game conversation.
    # Do not register a legacy transcript delivery watcher for this session.
    VoiceConverse.start_session(instance, target, allowed_tools: [], client_session_key: id, client: self())
  end

  defp start_session(_instance, %{"kind" => "game_conversation"}), do: {:error, :forbidden}

  defp start_session(instance, target), do: start_session(instance, target, [], &TranscriptDelivery.watch/3)

  defp start_session(instance, target, opts, watch) do
    with {:ok, id} = started <- VoiceConverse.start_session(instance, target, opts) do
      case watch.(instance, id, target) do
        :ok ->
          started

        {:error, reason} ->
          _ = VoiceConverse.end_session(instance, id, :transcript_delivery_unavailable)
          {:error, reason}
      end
    end
  end

  defp confirm_draft(%{"kind" => kind}, _instance, _id, _draft_id, _text)
       when kind in ["executor", "game_conversation"],
       do: {:error, :capability_unavailable}

  defp confirm_draft(_target, instance, id, draft_id, edited_text) do
    :ok = Delivery.watch(draft_id, id, self())
    opts = [origin: :client] ++ if(is_nil(edited_text), do: [], else: [edited_text: edited_text])

    with {:error, _reason} = error <- VoiceConverse.confirm_draft(instance, id, draft_id, opts) do
      Delivery.unwatch(draft_id)
      error
    end
  end

  defp claims(conn, opts, scope) do
    with token when is_binary(token) and byte_size(token) <= @max_token_bytes <- token(conn),
         {:ok, %{subject: subject, target: target} = claims} when is_binary(subject) and is_map(target) <-
           verify(opts[:token_issuer], token, scope) do
      claims
    else
      _ -> nil
    end
  end

  # This issuer only performs local HMAC verification. Scheduling it through the
  # 50 ms external-port deadline rejects valid tokens when the host is busy.
  defp verify(OgmVoice.TokenIssuer, token, scope) do
    OgmVoice.TokenIssuer.verify(token, scope, [])
  rescue
    _error -> {:error, :unavailable}
  catch
    _kind, _reason -> {:error, :unavailable}
  end

  defp verify(issuer, token, scope), do: Ports.call_port(issuer, :verify, [token, scope, []], :token)

  defp token(conn) do
    case Plug.Conn.get_req_header(conn, "authorization") do
      ["Bearer " <> token] when token != "" -> token
      [_ | _] -> nil
      [] -> Plug.Conn.fetch_query_params(conn).query_params["token"]
    end
  end
end
