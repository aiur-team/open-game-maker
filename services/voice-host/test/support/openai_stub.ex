defmodule OgmVoice.Test.OpenAIStub do
  @moduledoc """
  Stands in for OpenAI's realtime transcription WebSocket on a loopback port. It reports the upgrade
  and every client event to the test process, which answers with `emit/2`. `refuse: {status, body}`
  answers the upgrade with a plain HTTP error instead.
  """
  @behaviour Plug

  defmodule Socket do
    @moduledoc false
    @behaviour WebSock

    @impl true
    def init(test) do
      send(test, {:openai_socket, self()})
      {:push, {:text, ~s({"type":"session.created"})}, test}
    end

    @impl true
    def handle_in({json, _opts}, test) do
      send(test, {:openai_event, Jason.decode!(json)})
      {:ok, test}
    end

    @impl true
    def handle_info({:emit, :close}, test), do: {:stop, :normal, test}
    def handle_info({:emit, event}, test), do: {:push, {:text, Jason.encode!(event)}, test}
  end

  def start!(test, opts \\ []) do
    {:ok, pid} =
      Bandit.start_link(plug: {__MODULE__, [test: test] ++ opts}, ip: {127, 0, 0, 1}, port: 0, startup_log: false)

    {:ok, {_ip, port}} = ThousandIsland.listener_info(pid)
    "ws://127.0.0.1:#{port}/v1/realtime?intent=transcription"
  end

  def emit(socket, event), do: send(socket, {:emit, event})

  @impl true
  def init(opts), do: opts

  @impl true
  def call(conn, opts) do
    send(
      opts[:test],
      {:openai_upgrade, "#{conn.request_path}?#{conn.query_string}", Plug.Conn.get_req_header(conn, "authorization")}
    )

    case opts[:refuse] do
      nil -> WebSockAdapter.upgrade(conn, Socket, opts[:test], [])
      {status, body} -> Plug.Conn.send_resp(conn, status, Jason.encode!(body))
    end
  end
end
