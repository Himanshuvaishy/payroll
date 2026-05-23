# One-time broadcast: nudge every active Salad House staff member to
# install APK build 2 (the first one with the in-app update checker).
# Future releases auto-prompt — this script only exists to bridge the
# chicken-and-egg gap for the current 1.0.0+1 installs in the field.
#
# Run on the droplet:
#   /opt/payroll/backend/bin/payroll eval \
#     'Code.eval_file("/opt/payroll/backend/priv/scripts/broadcast_app_update_2026_05_23.exs")'
#
# Idempotent guard: notifications are insert-only (we don't dedupe).
# Re-running this would send a second SMS and second notification.
# Don't re-run without bumping the script name.

import Ecto.Query

alias Payroll.Repo
alias Payroll.Accounts.{User, Membership}
alias Payroll.HR.Employee
alias Payroll.Notifications.Notification
alias Payroll.SMS.Twilio
alias Payroll.Accounts.Company

apk_url = "https://payroll.amigo.gg/uploads/app/payroll-mobile.apk"
new_version = "1.1.0"

# SMS body — kept under 160 chars so it ships as one segment.
# Twilio quotes ~₹0.5/segment for India; 17 segments ≈ ₹8.5 total.
sms_body =
  "Amigo's PayRoll: app v#{new_version} is ready (dark mode, faster sync). " <>
    "Tap to install: #{apk_url}"

# In-app notification copy — bigger body since there's no segment limit.
# Mentions the SMS so staff who saw both know they're the same event.
notif_title = "📱 New app version available"

notif_body =
  "Version #{new_version} brings dark mode, the new app icon, and faster " <>
    "attendance sync. We also sent you an SMS with the download link.\n\n" <>
    "Open this URL in your browser to install:\n#{apk_url}"

company_id =
  Repo.one!(
    from c in Company,
      where: c.slug == "the-salad-house",
      select: c.id
  )

# Target set: active employees AND any non-employee owner/admin/hr
# (Shashank doesn't have an employee record, but he should hear about
# the new build too — same logic applies to any future "co-owner that
# never sits in the employees table").
employee_user_ids =
  Repo.all(
    from e in Employee,
      where: e.company_id == ^company_id and e.status == "active",
      select: e.user_id
  )

membership_user_ids =
  Repo.all(
    from m in Membership,
      where:
        m.company_id == ^company_id and m.active == true and
          m.role in ["owner", "admin", "hr"],
      select: m.user_id
  )

target_ids = (employee_user_ids ++ membership_user_ids) |> Enum.uniq()

users =
  Repo.all(
    from u in User,
      where: u.id in ^target_ids,
      select: %{id: u.id, name: u.name, phone: u.phone, email: u.email}
  )

IO.puts(
  "→ Broadcasting v#{new_version} to #{length(users)} users in The Salad House"
)

IO.puts("")

now = DateTime.utc_now() |> DateTime.truncate(:second)

results =
  Enum.map(users, fn u ->
    # SMS only if there's a phone. Twilio.send returns
    # {:ok, sid} | {:error, reason}. We treat exceptions as :error
    # so one Twilio hiccup doesn't abort the whole broadcast.
    sms =
      cond do
        is_nil(u.phone) or u.phone == "" ->
          {:skip, :no_phone}

        true ->
          try do
            Twilio.send(u.phone, sms_body)
          rescue
            e -> {:error, Exception.message(e)}
          end
      end

    # In-app notification — fire even if SMS was skipped/failed so
    # phoneless owners (Shashank) still get the news.
    notif =
      %Notification{}
      |> Notification.changeset(%{
        user_id: u.id,
        company_id: company_id,
        type: "app_update",
        title: notif_title,
        body: notif_body,
        data: %{
          "apk_url" => apk_url,
          "version" => new_version,
          "build" => 2
        }
      })
      |> Repo.insert()

    sms_tag =
      case sms do
        {:ok, _} -> "SMS ✓"
        {:skip, :no_phone} -> "SMS — (no phone)"
        {:error, reason} -> "SMS ✗ #{inspect(reason) |> String.slice(0, 60)}"
        other -> "SMS ? #{inspect(other) |> String.slice(0, 60)}"
      end

    notif_tag =
      case notif do
        {:ok, _} -> "notif ✓"
        {:error, cs} -> "notif ✗ #{inspect(cs.errors) |> String.slice(0, 60)}"
      end

    name_padded = String.pad_trailing(u.name || "—", 22)
    phone_padded = String.pad_trailing(u.phone || "—", 16)
    IO.puts("  #{name_padded} #{phone_padded} #{sms_tag}  ·  #{notif_tag}")

    %{name: u.name, phone: u.phone, sms: sms, notif: elem(notif, 0)}
  end)

_ = now

sms_ok = Enum.count(results, fn r -> match?({:ok, _}, r.sms) end)
sms_skip = Enum.count(results, fn r -> match?({:skip, _}, r.sms) end)
sms_err = Enum.count(results, fn r -> match?({:error, _}, r.sms) end)
notif_ok = Enum.count(results, fn r -> r.notif == :ok end)

IO.puts("")
IO.puts("─" |> String.duplicate(60))
IO.puts(
  "Done.  SMS sent: #{sms_ok}   skipped (no phone): #{sms_skip}   " <>
    "errors: #{sms_err}   in-app notifications: #{notif_ok}"
)
