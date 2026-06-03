defmodule PayrollWeb.DocumentController do
  use PayrollWeb, :controller

  alias Payroll.{Documents, HR, Scope}

  @doc """
  List documents.
    - default: signed-in user's own
    - owner / admin / HR can pass ?employee_id=N to view someone else's
    - owner / admin can pass ?all=true to view everyone's (HR excluded;
      they should drill into a specific employee, not bulk-export)

  PRIVACY: Without the Scope.viewer? broadening on the
  ?employee_id branch (added 2026-06-03), HR users hitting the
  admin employee-detail page were silently FALLING THROUGH to the
  own-docs path — so Om (hr) saw HIS OWN documents listed on every
  employee profile he opened. Caught by Himanshu's screenshot.
  """
  def index(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    cond do
      Scope.admin?(scope) and params["all"] == "true" ->
        json(conn, %{data: Enum.map(Documents.list_for_company(scope), &render_doc/1)})

      Scope.viewer?(scope) and params["employee_id"] ->
        case Integer.parse(to_string(params["employee_id"])) do
          {id, _} ->
            json(conn, %{data: Enum.map(Documents.list_for_employee(scope, id), &render_doc/1)})

          :error ->
            conn |> put_status(:bad_request) |> json(%{error: "invalid_id"})
        end

      true ->
        case HR.get_employee_for_user(scope, user.id) do
          nil ->
            json(conn, %{data: []})

          emp ->
            json(conn, %{data: Enum.map(Documents.list_for_employee(scope, emp.id), &render_doc/1)})
        end
    end
  end

  def create(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    target_emp_id =
      cond do
        Scope.admin?(scope) and params["employee_id"] ->
          case Integer.parse(to_string(params["employee_id"])) do
            {id, _} -> id
            :error -> nil
          end

        true ->
          case HR.get_employee_for_user(scope, user.id) do
            nil -> nil
            emp -> emp.id
          end
      end

    cond do
      is_nil(target_emp_id) ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{error: "no_employee_record — owners can't upload personal docs"})

      true ->
        kind = (params["kind"] || "other") |> to_string() |> String.downcase()

        case Documents.save_upload(scope, target_emp_id, kind, params["file"]) do
          {:ok, doc} ->
            conn |> put_status(:created) |> json(%{data: render_doc(doc)})

          {:error, %Ecto.Changeset{} = cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})

          {:error, msg} when is_binary(msg) ->
            conn |> put_status(:unprocessable_entity) |> json(%{error: msg})
        end
    end
  end

  def delete(%{assigns: %{scope: scope, current_user: user}} = conn, %{"id" => id}) do
    {emp_id, is_admin?} =
      case HR.get_employee_for_user(scope, user.id) do
        nil -> {nil, Scope.admin?(scope)}
        emp -> {emp.id, Scope.admin?(scope)}
      end

    case Integer.parse(to_string(id)) do
      {doc_id, _} ->
        case Documents.delete(scope, doc_id, emp_id, is_admin?) do
          {:ok, _} -> send_resp(conn, :no_content, "")
          {:error, :not_found} -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
          {:error, :forbidden} -> conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
          {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_delete"})
        end

      :error ->
        conn |> put_status(:bad_request) |> json(%{error: "invalid_id"})
    end
  end

  defp render_doc(d) do
    %{
      id: d.id,
      kind: d.kind,
      title: d.title,
      url: d.path,
      mime: d.mime,
      size_bytes: d.size_bytes,
      owner_id: d.owner_id,
      inserted_at: d.inserted_at
    }
  end

  defp errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end
end
