defmodule OgmVoice.Target do
  @moduledoc """
  The `VoiceTarget` a browser sends in its `start` frame (string keys, as decoded from JSON) and
  the cache key derived from it: `"scope:" <> session_id`, `"build:" <> job_id` or
  `"questions:" <> game_id <> ":" <> creator_id`.
  """

  @spec key(term()) :: {:ok, String.t()} | :error
  def key(%{"kind" => "scope", "game_id" => game, "session_id" => session, "creator_id" => creator})
      when is_binary(game) and game != "" and is_binary(creator) and creator != "" and is_binary(session) and
             session != "",
      do: {:ok, "scope:" <> session}

  def key(%{"kind" => "build", "game_id" => game, "job_id" => job, "ticket" => ticket, "creator_id" => creator})
      when is_binary(game) and game != "" and is_binary(ticket) and ticket != "" and is_binary(creator) and
             creator != "" and is_binary(job) and job != "",
      do: {:ok, "build:" <> job}

  # A quick question session (#612) belongs to the game and the creator, not to one build.
  def key(%{"kind" => "questions", "game_id" => game, "creator_id" => creator})
      when is_binary(game) and game != "" and is_binary(creator) and creator != "",
      do: {:ok, "questions:" <> game <> ":" <> creator}

  def key(%{"kind" => "edit", "game_id" => game, "creator_id" => creator, "session_id" => session})
      when is_binary(game) and game != "" and is_binary(creator) and creator != "" and is_binary(session) and
             session != "",
      do: {:ok, "edit:" <> game <> ":" <> creator <> ":" <> session}

  def key(%{
        "kind" => "game_conversation",
        "game_id" => game,
        "creator_id" => creator,
        "session_id" => session,
        "branch_id" => branch
      })
      when is_binary(game) and game != "" and is_binary(creator) and creator != "" and is_binary(session) and
             session != "" and is_binary(branch) and branch != "" do
    case :unicode.characters_to_binary(branch, :utf8, :utf16) do
      utf16 when is_binary(utf16) and byte_size(utf16) <= 256 ->
        {:ok, "game_conversation:" <> game <> ":" <> creator <> ":" <> session}

      _invalid ->
        :error
    end
  end

  # A ticket's Conversation (#2275): `game_id` is the game, or "core" with an optional "pc" daemon.
  def key(%{"kind" => "ticket", "game_id" => game, "ticket" => ticket, "creator_id" => creator} = target)
      when is_binary(game) and game != "" and is_binary(ticket) and ticket != "" and is_binary(creator) and
             creator != "" do
    case Map.get(target, "daemon") do
      nil -> {:ok, "ticket:" <> game <> ":" <> ticket}
      "pc" -> {:ok, "ticket:" <> game <> ":pc:" <> ticket}
      _daemon -> :error
    end
  end

  # The instance owner's thread with the Executor (#2490): one per owner, so the key names only the owner.
  def key(%{"kind" => "executor", "game_id" => "core", "creator_id" => creator})
      when is_binary(creator) and creator != "",
      do: {:ok, "executor:" <> creator}

  def key(_target), do: :error

  @spec creator(term()) :: String.t() | nil
  def creator(%{"creator_id" => creator}) when is_binary(creator), do: creator
  def creator(_target), do: nil
end
