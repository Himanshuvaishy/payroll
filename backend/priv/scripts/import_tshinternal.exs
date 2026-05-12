# One-shot import of "The Salad House" data from the tshinternal Supabase project.
#
# Run on the droplet:
#   set -a && . /opt/payroll/backend.env && set +a && unset PHX_SERVER && \
#     MIX_ENV=prod mix run priv/scripts/import_tshinternal.exs

import Ecto.Query
require Logger

alias Payroll.{Accounts, Repo}
alias Payroll.Accounts.{Company, Membership}
alias Payroll.Attendance.{LeaveRequest, LeaveType}
alias Payroll.HR.Employee

# ------------------------------------------------------------------
# Config
# ------------------------------------------------------------------
supabase_url = "https://teshwkbtbvtglggbckni.supabase.co/rest/v1"

supabase_key =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRlc2h3a2J0YnZ0Z2xnZ2Jja25pIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzEyNjUyNjMsImV4cCI6MjA4Njg0MTI2M30.HvtjK8U5O7tCdfbyHy5dlGoxzP7DDgzf0DPbhRVpLZ4"

company_name = "The Salad House"
company_slug = "the-salad-house"
owner_email = "owner@thesaladhouse.import"
owner_phone = "+919000000000"
owner_password = "ChangeMe2026!"
phone_prefix = "+919000000"

headers = [
  {"apikey", supabase_key},
  {"Authorization", "Bearer #{supabase_key}"},
  {"Accept", "application/json"}
]

fetch = fn path ->
  case Req.get(supabase_url <> path, headers: headers) do
    {:ok, %{status: 200, body: body}} -> body
    other -> raise "supabase fetch failed: #{inspect(other)}"
  end
end

# ------------------------------------------------------------------
# 1. Company + Owner (placeholder)
# ------------------------------------------------------------------
company =
  case Repo.get_by(Company, slug: company_slug) do
    nil ->
      {:ok, c} = Accounts.create_company(%{"name" => company_name, "slug" => company_slug})
      IO.puts("✓ created company: #{c.name} (id=#{c.id})")
      c

    existing ->
      IO.puts("• company already exists: #{existing.name} (id=#{existing.id})")
      existing
  end

owner_user =
  case Accounts.get_user_by_email(owner_email) do
    nil ->
      {:ok, u} =
        Accounts.register_user(%{
          "name" => "The Salad House Owner",
          "email" => owner_email,
          "phone" => owner_phone,
          "password" => owner_password
        })

      IO.puts("✓ created placeholder Owner: #{u.email} / #{owner_password}")
      u

    existing ->
      IO.puts("• Owner already exists: #{existing.email}")
      existing
  end

case Repo.get_by(Membership, company_id: company.id, user_id: owner_user.id) do
  nil ->
    {:ok, _} = Accounts.add_membership(company.id, owner_user.id, "owner")
    IO.puts("✓ added Owner membership")

  _ ->
    IO.puts("• Owner membership already present")
end

# ------------------------------------------------------------------
# 2. Employees
# ------------------------------------------------------------------
IO.puts("\n--- Importing employees from Supabase ---")
sup_employees = fetch.("/employees?select=*&order=created_at.asc")
IO.puts("Supabase returned #{length(sup_employees)} employees")

# We want stable phone allocation, so sort by name and assign sequentially.
sup_employees_sorted = Enum.sort_by(sup_employees, & &1["name"])

{name_to_employee, _} =
  Enum.reduce(Enum.with_index(sup_employees_sorted, 1), {%{}, 0}, fn {emp, idx}, {acc, _} ->
    name = emp["name"] |> to_string() |> String.trim()

    if name == "" do
      {acc, idx}
    else
      shift =
        case emp["shift"] do
          s when s in ["morning", "evening"] -> s
          _ -> "morning"
        end

      join_date =
        case emp["join_date"] do
          nil -> Date.utc_today()
          ds -> Date.from_iso8601!(ds)
        end

      raw_pw = emp["password"] |> to_string() |> String.trim()
      password = if String.length(raw_pw) >= 8, do: raw_pw, else: "TempPass2026!"

      safe_name =
        name |> String.downcase() |> String.replace(~r/[^a-z0-9]/, "")

      email = "#{safe_name}@thesaladhouse.import"
      phone = phone_prefix <> String.pad_leading(to_string(idx), 3, "0")

      user_result =
        case Accounts.get_user_by_email(email) do
          nil ->
            Accounts.register_user(%{
              "name" => name,
              "email" => email,
              "phone" => phone,
              "password" => password
            })

          existing ->
            {:ok, existing}
        end

      case user_result do
        {:ok, user} ->
          # membership
          case Repo.get_by(Membership, company_id: company.id, user_id: user.id) do
            nil -> {:ok, _} = Accounts.add_membership(company.id, user.id, "employee")
            _ -> :ok
          end

          # employee record
          employee_code = "TSH-#{String.pad_leading(to_string(idx), 3, "0")}"

          employee =
            case Repo.get_by(Employee, user_id: user.id, company_id: company.id) do
              nil ->
                {:ok, e} =
                  %Employee{}
                  |> Employee.changeset(%{
                    "user_id" => user.id,
                    "company_id" => company.id,
                    "employee_code" => employee_code,
                    "date_of_joining" => join_date,
                    "shift" => shift,
                    "status" => "active"
                  })
                  |> Repo.insert()

                e

              existing ->
                existing
            end

          IO.puts("  ✓ #{name} → #{email} / #{phone} (#{employee_code}, shift=#{shift})")
          {Map.put(acc, name, employee), idx}

        {:error, cs} ->
          IO.puts(
            "  ✗ FAILED #{name}: #{inspect(Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end))}"
          )

          {acc, idx}
      end
    end
  end)

IO.puts("Imported #{map_size(name_to_employee)} employees")

# ------------------------------------------------------------------
# 3. Absences → approved Casual Leave (paid, lop_days = 0)
# ------------------------------------------------------------------
IO.puts("\n--- Importing absences ---")

cl_type =
  case Repo.get_by(LeaveType, company_id: company.id, code: "CL") do
    nil ->
      # Defaults seeder runs on Accounts.create_company; should be present, but
      # be defensive.
      {:ok, t} =
        %LeaveType{}
        |> LeaveType.changeset(%{
          "company_id" => company.id,
          "name" => "Casual Leave",
          "code" => "CL",
          "annual_quota" => Decimal.new(12),
          "monthly_quota" => Decimal.new(1)
        })
        |> Repo.insert()

      t

    t ->
      t
  end

sup_absences = fetch.("/employee_absences?select=*&order=date.asc")
IO.puts("Supabase returned #{length(sup_absences)} absences")

{ok_count, skip_count, dup_count} =
  Enum.reduce(sup_absences, {0, 0, 0}, fn ab, {ok, sk, du} ->
    name = ab["employee_name"] |> to_string() |> String.trim()
    emp = Map.get(name_to_employee, name)

    cond do
      is_nil(emp) ->
        IO.puts("  • SKIP no match: #{name} on #{ab["date"]}")
        {ok, sk + 1, du}

      true ->
        date = Date.from_iso8601!(ab["date"])
        reason = (ab["reason"] || "Imported from previous system") |> to_string()

        # Avoid duplicate inserts on re-run
        existing =
          Repo.one(
            from r in LeaveRequest,
              where:
                r.employee_id == ^emp.id and r.start_date == ^date and r.end_date == ^date and
                  r.leave_type_id == ^cl_type.id,
              limit: 1
          )

        if existing do
          {ok, sk, du + 1}
        else
          changeset =
            LeaveRequest.changeset(%LeaveRequest{}, %{
              "employee_id" => emp.id,
              "leave_type_id" => cl_type.id,
              "start_date" => date,
              "end_date" => date,
              "days" => Decimal.new(1),
              "status" => "approved",
              "reason" => reason,
              "lop_days" => Decimal.new(0)
            })

          case Repo.insert(changeset) do
            {:ok, _} ->
              {ok + 1, sk, du}

            {:error, cs} ->
              IO.puts(
                "  • SKIP invalid: #{name} #{ab["date"]} — #{inspect(Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end))}"
              )

              {ok, sk + 1, du}
          end
        end
    end
  end)

IO.puts("\n=== DONE ===")
IO.puts("Company:           #{company.name} (id=#{company.id})")
IO.puts("Owner login:       #{owner_email}  /  #{owner_password}")
IO.puts("Owner phone:       #{owner_phone}  (placeholder — change after login)")
IO.puts("Employees imported: #{map_size(name_to_employee)}")
IO.puts("Absences imported: #{ok_count}  (skipped: #{skip_count}, duplicates: #{dup_count})")
IO.puts("\nEvery imported employee has email firstname@thesaladhouse.import and a placeholder")
IO.puts("phone +91-9000000XXX. They CAN log in with their old password (or 'TempPass2026!' if")
IO.puts("blank in Supabase) but won't receive SMS until phones are fixed via the Edit form.")
