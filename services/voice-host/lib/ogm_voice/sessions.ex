defmodule OgmVoice.Sessions do
  @moduledoc """
  Counts the live browser sessions (two-way calls and dictations) so a deploy can drain them (#2285).

  The socket process admits itself before its WebSocket upgrade and is counted until it exits. Once
  `drain/1` is called, admission is refused, so `ops/bin/ogm-voice-host` can wait for the count to
  reach zero before it restarts the host.
  """

  use GenServer

  def start_link(opts) do
    {name, opts} = Keyword.pop(opts, :name, __MODULE__)
    GenServer.start_link(__MODULE__, opts, name: name)
  end

  @doc "Counts `owner` as a live session until it exits; refused once the host drains."
  @spec admit(GenServer.server(), pid()) :: :ok | {:error, :draining}
  def admit(server \\ __MODULE__, owner \\ self()), do: GenServer.call(server, {:admit, owner})

  @doc "Stops admitting sessions. Live sessions continue until they end."
  @spec drain(GenServer.server()) :: :ok
  def drain(server \\ __MODULE__), do: GenServer.call(server, :drain)

  @spec status(GenServer.server()) :: %{sessions: non_neg_integer(), draining: boolean()}
  def status(server \\ __MODULE__), do: GenServer.call(server, :status)

  @impl true
  def init(_opts), do: {:ok, %{owners: %{}, draining: false}}

  @impl true
  def handle_call({:admit, _owner}, _from, %{draining: true} = state), do: {:reply, {:error, :draining}, state}

  def handle_call({:admit, owner}, _from, %{owners: owners} = state) when is_map_key(owners, owner),
    do: {:reply, :ok, state}

  def handle_call({:admit, owner}, _from, state) when is_pid(owner) do
    Process.monitor(owner)
    {:reply, :ok, %{state | owners: Map.put(state.owners, owner, true)}}
  end

  def handle_call(:drain, _from, state), do: {:reply, :ok, %{state | draining: true}}

  def handle_call(:status, _from, state),
    do: {:reply, %{sessions: map_size(state.owners), draining: state.draining}, state}

  @impl true
  def handle_info({:DOWN, _monitor, :process, owner, _reason}, state),
    do: {:noreply, %{state | owners: Map.delete(state.owners, owner)}}

  def handle_info(_message, state), do: {:noreply, state}
end
