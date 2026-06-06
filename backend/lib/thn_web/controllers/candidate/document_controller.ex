defmodule ThnWeb.Candidate.DocumentController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Candidates
  alias ThnWeb.JSONHelpers

  def index(conn, _) do
    user = Guardian.Plug.current_resource(conn)
    list = Candidates.list_documents(user.id)
    json(conn, %{data: Enum.map(list, &JSONHelpers.candidate_document/1)})
  end

  def create(conn, params) do
    user = Guardian.Plug.current_resource(conn)
    attrs = Map.merge(params, %{"user_id" => user.id})

    case Candidates.create_document(attrs) do
      {:ok, d} -> conn |> put_status(201) |> json(%{data: JSONHelpers.candidate_document(d)})
      {:error, cs} ->
        conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def delete(conn, %{"id" => id}) do
    user = Guardian.Plug.current_resource(conn)
    d = Candidates.get_document!(id)

    if d.user_id == user.id do
      {:ok, _} = Candidates.delete_document(d)
      json(conn, %{ok: true})
    else
      conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
