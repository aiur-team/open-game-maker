defmodule OgmVoice.SessionsTest do
  use ExUnit.Case, async: true

  alias OgmVoice.Sessions

  setup do
    name = :"sessions_#{System.unique_integer([:positive])}"
    start_supervised!({Sessions, name: name})
    %{sessions: name}
  end

  test "counts each live owner once until it exits", %{sessions: sessions} do
    owner = spawn(fn -> Process.sleep(:infinity) end)
    assert :ok = Sessions.admit(sessions, owner)
    assert :ok = Sessions.admit(sessions, owner)
    assert :ok = Sessions.admit(sessions, self())
    assert %{sessions: 2, draining: false} = Sessions.status(sessions)

    Process.exit(owner, :kill)
    assert %{sessions: 1} = wait_for(sessions, 1)
  end

  test "a draining host keeps its sessions and admits no new one", %{sessions: sessions} do
    assert :ok = Sessions.admit(sessions, self())
    assert :ok = Sessions.drain(sessions)
    assert {:error, :draining} = Sessions.admit(sessions, spawn(fn -> :ok end))
    assert %{sessions: 1, draining: true} = Sessions.status(sessions)
  end

  defp wait_for(sessions, count, tries \\ 40) do
    status = Sessions.status(sessions)

    if status.sessions != count and tries > 0 do
      Process.sleep(10)
      wait_for(sessions, count, tries - 1)
    else
      status
    end
  end
end
