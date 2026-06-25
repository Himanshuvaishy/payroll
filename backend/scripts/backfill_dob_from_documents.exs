# Populate employees.date_of_birth (and pan / aadhaar_last4 when blank)
# by reading each employee's uploaded PAN / Aadhaar card with Claude
# vision. Feeds the birthday-greeting feature.
#
# Per employee:
#   * gather their "pan" + "aadhaar" documents
#   * run DobExtractor on each
#   * pick the best DOB: a full PAN/Aadhaar DOB beats a year-only one
#   * UPDATE date_of_birth (always refresh — admin asked to source from
#     the cards), fill pan / aadhaar_last4 only if currently blank
#
# Idempotent + safe to re-run. Skips employees with no id docs.
#
# Run on droplet (ANTHROPIC_API_KEY must be in backend.env):
#   /opt/payroll/backend/_build/prod/rel/payroll/bin/payroll rpc \
#     'Code.eval_file("/opt/payroll/backend/scripts/backfill_dob_from_documents.exs")'

import Ecto.Query
alias Payroll.Repo
alias Payroll.HR.Employee
alias Payroll.Documents.Document
alias Payroll.Documents.DobExtractor

docs =
  from(d in Document,
    where: d.owner_type == "employee" and d.kind in ["pan", "aadhaar"]
  )
  |> Repo.all()

by_emp = Enum.group_by(docs, & &1.owner_id)

IO.puts("Employees with PAN/Aadhaar docs: #{map_size(by_emp)}")

{updated, no_dob, errored} =
  Enum.reduce(by_emp, {0, 0, 0}, fn {emp_id, emp_docs}, {up, nd, er} ->
    emp = Repo.get(Employee, emp_id) |> Repo.preload(:user)
    name = if emp && emp.user, do: emp.user.name, else: "emp ##{emp_id}"

    # PAN first — its DOB is always a full date; Aadhaar can be year-only.
    ordered = Enum.sort_by(emp_docs, fn d -> if d.kind == "pan", do: 0, else: 1 end)

    results =
      Enum.map(ordered, fn d ->
        case DobExtractor.extract(d) do
          {:ok, fields} ->
            {:ok, d.kind, fields}

          {:error, reason} ->
            IO.puts("  #{name}: #{d.kind} extract failed — #{inspect(reason)}")
            {:error, d.kind, reason}
        end
      end)

    oks = for {:ok, kind, f} <- results, do: {kind, f}
    full_dob = Enum.find_value(oks, fn {_k, f} -> if f.dob && not f.dob_year_only, do: f.dob end)
    any_dob = full_dob || Enum.find_value(oks, fn {_k, f} -> f.dob end)
    pan = Enum.find_value(oks, fn {_k, f} -> f.pan end)
    a4 = Enum.find_value(oks, fn {_k, f} -> f.aadhaar_last4 end)

    cond do
      Enum.any?(results, fn r -> match?({:error, _, _}, r) end) and is_nil(any_dob) ->
        {up, nd, er + 1}

      is_nil(any_dob) ->
        IO.puts("  #{name}: no DOB found on any card")
        {up, nd + 1, er}

      true ->
        changes =
          %{date_of_birth: any_dob}
          |> then(fn m -> if is_nil(emp.pan) and pan, do: Map.put(m, :pan, pan), else: m end)
          |> then(fn m ->
            if is_nil(emp.aadhaar_last4) and a4, do: Map.put(m, :aadhaar_last4, a4), else: m
          end)

        {:ok, _} =
          emp
          |> Ecto.Changeset.change(changes)
          |> Repo.update()

        extras =
          [pan && "pan=#{pan}", a4 && "aadhaar_last4=#{a4}"]
          |> Enum.reject(&is_nil/1)
          |> Enum.join(", ")

        IO.puts(
          "  #{name}: DOB=#{any_dob}#{if extras != "", do: " (#{extras})", else: ""}"
        )

        {up + 1, nd, er}
    end
  end)

IO.puts("")
IO.puts("Done.")
IO.puts("  DOB set: #{updated}")
IO.puts("  no DOB readable: #{no_dob}")
IO.puts("  errored: #{errored}")
