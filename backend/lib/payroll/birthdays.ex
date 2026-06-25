defmodule Payroll.Birthdays do
  @moduledoc """
  Sends a birthday greeting to every active employee whose Date of
  Birth falls on today (IST).

  DOB source: `employees.date_of_birth`, which is populated from the
  PAN / Aadhaar scans an employee uploaded (see
  `Payroll.Documents.DobExtractor`). Per Himanshu 2026-06-17: only
  employees who HAVE a DOB on file are greeted — anyone without an
  uploaded ID document is silently skipped (`date_of_birth IS NULL`
  filters them out). No nagging, no placeholder dates.

  Delivery rides the same rails as every other employee notification:
    * `Payroll.SMS.send/2` — WhatsApp-first → SMS fallback, honouring
      the NOTIFY_PREFERENCE env var (so it matches OTP / reminder
      delivery, no separate channel to configure).
    * `Payroll.Notifications.notify_user/6` — in-app bell + FCM push.

  Idempotent per calendar year: a `birthday_greeting` notification row
  is written for each greeted user, and we skip anyone who already has
  one stamped this year. So a double-fire of the daily timer (or a
  manual re-run) never double-greets.

  Invoked once a day from the release via systemd timer
  (payroll-birthday-greeting.timer, 03:30 UTC = 09:00 IST).
  """

  import Ecto.Query
  require Logger

  alias Payroll.Repo
  alias Payroll.HR.Employee
  alias Payroll.Accounts.{Company, User}
  alias Payroll.Notifications
  alias Payroll.Notifications.Notification

  @ist_offset_seconds 19_800

  @doc """
  Cron entry point — greet everyone whose birthday is today (IST).
  """
  def greet_today, do: greet_for_date(ist_today())

  @doc """
  Greet every active employee whose DOB month+day matches `date`.
  Returns `{:ok, %{greeted: n, skipped: n, failed: n}}`.
  """
  def greet_for_date(%Date{} = date) do
    employees = birthday_employees(date)

    Logger.info("[Birthdays] #{Date.to_iso8601(date)}: #{length(employees)} birthday(s) today")

    tally =
      Enum.reduce(employees, %{greeted: 0, skipped: 0, failed: 0}, fn emp, acc ->
        cond do
          already_greeted_this_year?(emp.user_id, date.year) ->
            Map.update!(acc, :skipped, &(&1 + 1))

          true ->
            case greet!(emp, date) do
              :ok -> Map.update!(acc, :greeted, &(&1 + 1))
              :error -> Map.update!(acc, :failed, &(&1 + 1))
            end
        end
      end)

    Logger.info("[Birthdays] done — #{inspect(tally)}")
    {:ok, tally}
  end

  @doc """
  Dry-run: who WOULD be greeted on `date`, with the rendered message.
  Sends nothing. Handy for verifying selection + copy before a real run.
  """
  def preview_for_date(%Date{} = date) do
    date
    |> birthday_employees()
    |> Enum.map(fn emp ->
      %{
        employee_id: emp.id,
        name: emp.user && emp.user.name,
        phone: emp.user && emp.user.phone,
        dob: emp.date_of_birth,
        already_greeted: already_greeted_this_year?(emp.user_id, date.year),
        message: message_for(emp)
      }
    end)
  end

  # ----- internals -----

  defp birthday_employees(%Date{month: m, day: d}) do
    from(e in Employee,
      join: u in User,
      on: u.id == e.user_id,
      where:
        e.status == "active" and not is_nil(e.date_of_birth) and
          fragment("EXTRACT(MONTH FROM ?)", e.date_of_birth) == ^m and
          fragment("EXTRACT(DAY FROM ?)", e.date_of_birth) == ^d,
      preload: [user: u, company: ^from(c in Company)]
    )
    |> Repo.all()
  end

  defp greet!(%Employee{} = emp, %Date{} = date) do
    title = "Happy Birthday, #{first_name(emp.user && emp.user.name)}! 🎉"
    body = message_for(emp)

    # In-app bell + FCM push. Doubles as the per-year idempotency marker.
    Notifications.notify_user(emp.user_id, emp.company_id, "birthday_greeting", title, body, %{
      "date" => Date.to_iso8601(date)
    })

    # WhatsApp / SMS — best-effort; a missing phone just means in-app only.
    phone = emp.user && emp.user.phone

    if is_binary(phone) and phone != "" do
      case Payroll.SMS.send(phone, "#{title}\n#{body}") do
        {:ok, _} ->
          :ok

        {:error, reason} ->
          Logger.warning("[Birthdays] SMS/WhatsApp failed for emp #{emp.id}: #{inspect(reason)}")
          # In-app already delivered, so the greeting still "happened".
          :ok
      end
    else
      Logger.info("[Birthdays] emp #{emp.id} has no phone — in-app greeting only")
      :ok
    end
  rescue
    e ->
      Logger.error("[Birthdays] greet failed for emp #{emp.id}: #{Exception.message(e)}")
      :error
  end

  defp message_for(%Employee{} = emp) do
    company = (emp.company && emp.company.name) || "The Salad House"
    name = first_name(emp.user && emp.user.name)

    "Hi #{name}, wishing you a very Happy Birthday from all of us at #{company}! 🎂 " <>
      "Thank you for being part of the team. Have a wonderful day! 🎉"
  end

  defp first_name(nil), do: "there"

  defp first_name(full) when is_binary(full) do
    case String.split(String.trim(full), ~r/\s+/, parts: 2) do
      [first | _] when first != "" -> first
      _ -> "there"
    end
  end

  defp already_greeted_this_year?(user_id, year) when is_integer(user_id) do
    Repo.exists?(
      from(n in Notification,
        where:
          n.user_id == ^user_id and n.type == "birthday_greeting" and
            fragment("EXTRACT(YEAR FROM ?)", n.inserted_at) == ^year
      )
    )
  end

  defp ist_today do
    DateTime.utc_now()
    |> DateTime.add(@ist_offset_seconds, :second)
    |> DateTime.to_date()
  end
end
