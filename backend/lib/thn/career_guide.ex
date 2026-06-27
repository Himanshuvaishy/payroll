defmodule Thn.CareerGuide do
  @moduledoc """
  Editable culinary career ladder + salary bands — the ATS "Career &
  Salary Guide" reference chart. Global catalogue like Thn.Institutes,
  ordered by `position` (blank position on create appends to the end).
  Per Himanshu 2026-06-26 ("these should be CRUD operations there").
  """
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.CareerGuide.Level

  def list do
    Repo.all(from l in Level, order_by: [asc: l.position, asc: l.inserted_at])
  end

  def get(id), do: Repo.get(Level, id)

  def create(attrs, created_by_user_id \\ nil) do
    attrs =
      attrs
      |> stringify_keys()
      |> ensure_position()
      |> Map.put("created_by_user_id", created_by_user_id)

    %Level{}
    |> Level.changeset(attrs)
    |> Repo.insert()
  end

  def update(%Level{} = level, attrs) do
    level
    |> Level.changeset(stringify_keys(attrs))
    |> Repo.update()
  end

  def delete(%Level{} = level), do: Repo.delete(level)

  defp stringify_keys(attrs) do
    for {k, v} <- attrs, into: %{}, do: {to_string(k), v}
  end

  # Append to the end when no usable position was supplied.
  defp ensure_position(attrs) do
    case Map.get(attrs, "position") do
      p when is_integer(p) -> attrs
      p when is_binary(p) -> if String.trim(p) == "", do: Map.put(attrs, "position", next_position()), else: attrs
      _ -> Map.put(attrs, "position", next_position())
    end
  end

  defp next_position do
    (Repo.one(from l in Level, select: max(l.position)) || 0) + 1
  end
end
