defmodule Payroll.Shifts do
  @moduledoc """
  Company-scoped shift CRUD + the lookup helpers that downstream
  attendance / reminder / auto-checkout logic uses to read the
  current cutoffs for a given shift code.

  Soft-delete model: `delete_shift/2` flips `active = false` rather
  than removing the row, so payslip snapshots and audit logs that
  reference older shift codes keep their meaning.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.Shifts.Shift
  alias Payroll.HR.{Employee, ShiftOverride}

  @doc """
  List active RECURRING shifts for the scope's company, ordered by
  sort_order then name. The Daily Attendance page and the Team Timings
  panel both use this — they should always render shifts in the same
  order. One-day "event shifts" (event_date IS NOT NULL) are excluded
  here so the regular picker stays clean; use `list_event_shifts/3` to
  fetch those.
  """
  def list_active(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    from(s in Shift,
      where:
        s.company_id == ^company_id and s.active == true and
          is_nil(s.event_date),
      order_by: [asc: s.sort_order, asc: s.name]
    )
    |> Repo.all()
  end

  @doc """
  Like `list_active/1` but includes deactivated shifts too. Used by
  audit / admin tooling, not the regular UI.
  """
  def list_all(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    from(s in Shift,
      where: s.company_id == ^company_id,
      order_by: [asc: s.sort_order, asc: s.name]
    )
    |> Repo.all()
  end

  def get_shift!(%Scope{} = scope, id) do
    company_id = Scope.company_id(scope)
    Repo.get_by!(Shift, id: id, company_id: company_id)
  end

  @doc """
  Single shift by its `code`. Returns nil if no row exists or if the
  shift is deactivated. The attendance / reminder code paths use this
  to resolve `employee.shift` (a code) to the current timings.

  Caching this in process memory was tempting but the read path is
  cheap (one row, indexed lookup) and we want admin edits to take
  effect on the next request — no cache invalidation logic to debug
  later.
  """
  def get_active_shift(company_id, code)
      when is_integer(company_id) and is_binary(code) do
    Repo.one(
      from s in Shift,
        where:
          s.company_id == ^company_id and s.code == ^code and s.active == true,
        limit: 1
    )
  end

  def get_active_shift(_, _), do: nil

  # Shifts that auto-detect treats as part of the same "team". Kitchen
  # is a pair (morning + evening) — an evening-permanent employee who
  # shows up at 7 AM is clearly working morning. Tech and Ops are
  # single-shift teams; auto-detect never moves them sideways into
  # kitchen because the staff are domain-specific (cook vs developer).
  #
  # Per Shashank 2026-05-30: "shift change only in kitchen team, do not
  # touch other team". Bug that prompted this: Dilbar (permanent=evening)
  # tapped at 11:32 AM and the bare distance heuristic picked Tech
  # (start 09:00 → 152min away) over Morning (start 07:00 → 272min away).
  # The fix narrows candidates to same-team BEFORE scoring.
  @kitchen_codes ~w(morning evening)

  defp shift_team(code) when is_binary(code) do
    cond do
      code in @kitchen_codes -> :kitchen
      code == "tech" -> :tech
      code == "ops" -> :ops
      # Event shifts (event_YYYYMMDD_xxxx) + any custom codes: their
      # own team, so they never get auto-swapped TO from a different
      # permanent. Event-shift assignment uses explicit shift_overrides
      # rows at create time anyway, so auto-detect doesn't need to
      # touch them.
      true -> :other
    end
  end

  defp shift_team(_), do: :other

  @doc """
  Auto-shift detection: given the current IST clock (as minutes since
  midnight) and the company's active shifts (recurring + today's event
  shifts), return the shift `code` whose timing window best matches the
  current moment — constrained to the **same team** as the employee's
  permanent shift — or `nil` if no shift is a meaningful fit.

  Used at check-in time by `Payroll.Attendance.check_in/2` to detect
  when an employee whose permanent shift is, say, Evening (15:00–23:59)
  is actually tapping in at 06:50 — clearly working Morning today. A
  `shift_overrides` row gets upserted for `(employee, today, morning)`
  and every downstream system (late cutoff, auto-checkout cron,
  snapshot SMS, dashboard, admin grid) automatically picks it up via
  the existing `Payroll.HR.shift_for_date/2` lookup.

  Team boundary (kitchen ⇄ kitchen only, tech/ops single-team):

    permanent = morning  → candidates = [morning, evening]
    permanent = evening  → candidates = [morning, evening]
    permanent = tech     → candidates = [tech]    (never auto-moved)
    permanent = ops      → candidates = [ops]     (never auto-moved)
    permanent = event_*  → candidates = []        (explicit assignment only)

  Scoring tiers (within team — highest → lowest):

    :best — `now` ∈ [start − 60min, start + 90min]
            (employee arrived around shift start)
    :ok   — `now` ∈ [start, end] (mid-shift arrival, e.g. half-day)
    :none — outside both windows → ignored

  Within a tier, the candidate whose `start_time` is closest to `now`
  wins.
  """
  def detect_best_fit_for_now(company_id, %Date{} = today, now_ist_minutes, permanent_shift_code)
      when is_integer(company_id) and is_integer(now_ist_minutes) do
    permanent_team = shift_team(permanent_shift_code)

    list_assignable_shifts_for_date(company_id, today)
    |> Enum.filter(fn s -> shift_team(s.code) == permanent_team end)
    |> Enum.map(&score_shift_fit(&1, now_ist_minutes))
    |> Enum.reject(&is_nil/1)
    |> Enum.sort_by(fn {_shift, tier_order, distance} -> {tier_order, distance} end)
    |> case do
      [{best_shift, _tier, _dist} | _] -> best_shift.code
      [] -> nil
    end
  end

  def detect_best_fit_for_now(_, _, _, _), do: nil

  # Legacy 3-arity kept for any callers that didn't pass a permanent
  # shift code. Without the constraint, this would re-introduce the
  # cross-team bug, so we just return nil — caller falls back to
  # permanent shift, which is the safe default.
  def detect_best_fit_for_now(_, _, _), do: nil

  # Returns either {shift, tier_order, distance_minutes} or nil if no fit.
  # tier_order: 0 = :best (around start), 1 = :ok (mid-window).
  defp score_shift_fit(%Shift{} = shift, now_minutes) do
    start_min = parse_hhmm_to_minutes(shift.start_time)
    end_min = parse_hhmm_to_minutes(shift.end_time)

    cond do
      is_nil(start_min) or is_nil(end_min) ->
        nil

      now_minutes >= start_min - 60 and now_minutes <= start_min + 90 ->
        {shift, 0, abs(now_minutes - start_min)}

      now_minutes >= start_min and now_minutes <= end_min ->
        {shift, 1, abs(now_minutes - start_min)}

      true ->
        nil
    end
  end

  # Active shifts the employee MAY land on for `date`: all recurring
  # (event_date IS NULL) + any one-day event shifts scheduled for `date`.
  # Deactivated shifts are excluded so a closed kitchen line doesn't get
  # auto-picked. Caller filters further if employee isn't assigned to
  # the event shift (event-shift assignment is via shift_overrides, so
  # by the time we run auto-detect a non-assigned employee wouldn't see
  # this code path — the override already exists).
  defp list_assignable_shifts_for_date(company_id, %Date{} = date) do
    from(s in Shift,
      where: s.company_id == ^company_id and s.active == true,
      where: is_nil(s.event_date) or s.event_date == ^date
    )
    |> Repo.all()
  end

  defp parse_hhmm_to_minutes(s) when is_binary(s) do
    case String.split(s, ":") do
      [h, m] ->
        with {hi, ""} <- Integer.parse(h),
             {mi, ""} <- Integer.parse(m) do
          hi * 60 + mi
        else
          _ -> nil
        end

      _ ->
        nil
    end
  end

  defp parse_hhmm_to_minutes(_), do: nil

  @doc """
  Create a new shift. Sort order defaults to "after every existing
  shift" so the new team appears last in the Daily Attendance grid;
  admin can reorder afterwards (future work, not in this cut).
  """
  def create_shift(%Scope{} = scope, attrs) do
    unless Scope.admin?(scope), do: raise("admin_only")
    company_id = Scope.company_id(scope)

    next_sort =
      Repo.one(
        from s in Shift,
          where: s.company_id == ^company_id,
          select: coalesce(max(s.sort_order), 0)
      ) || 0

    attrs =
      attrs
      |> stringify()
      |> Map.put_new("company_id", company_id)
      |> Map.put_new("sort_order", next_sort + 1)

    %Shift{}
    |> Shift.changeset(attrs)
    |> Repo.insert()
  end

  def update_shift(%Scope{} = scope, %Shift{} = shift, attrs) do
    unless Scope.admin?(scope), do: raise("admin_only")

    # `code` and `company_id` are deliberately stripped from the
    # update path — renaming the code would orphan every employee
    # whose `shift` field points at the old value. The "rename"
    # admin actually wants is a `name` change (display label),
    # which is allowed.
    attrs =
      attrs
      |> stringify()
      |> Map.drop(["code", "company_id"])

    shift
    |> Shift.changeset(Map.merge(stringify(Map.from_struct(shift)), attrs))
    |> Repo.update()
  end

  @doc """
  Soft-delete by flipping `active = false`. Blocked if there are
  still active employees assigned to this shift code — admin must
  move them to a different shift first. Returns
  `{:error, {:employees_assigned, count}}` in that case so the UI
  can show a friendly message.
  """
  def delete_shift(%Scope{} = scope, %Shift{} = shift) do
    unless Scope.admin?(scope), do: raise("admin_only")
    company_id = Scope.company_id(scope)

    employees_on_shift =
      Repo.aggregate(
        from(e in Employee,
          where:
            e.company_id == ^company_id and e.shift == ^shift.code and
              e.status == "active"
        ),
        :count
      )

    if employees_on_shift > 0 do
      {:error, {:employees_assigned, employees_on_shift}}
    else
      shift
      |> Ecto.Changeset.change(active: false)
      |> Repo.update()
    end
  end

  @doc """
  Seed the four default shifts for a new company. Called from
  `Payroll.Accounts.create_company/1` so a fresh tenant gets the
  same Kitchen AM / Kitchen PM / Tech / Ops starting point that
  existing companies inherited via the 20260516100000 migration.
  """
  def seed_defaults(company_id) when is_integer(company_id) do
    now = DateTime.utc_now() |> DateTime.truncate(:second)

    defaults = [
      %{code: "morning", name: "Kitchen AM", emoji: "🌅",
        start_time: "07:00", late_after_time: "07:15", end_time: "15:00", sort_order: 1},
      %{code: "evening", name: "Kitchen PM", emoji: "🌙",
        start_time: "15:00", late_after_time: "15:15", end_time: "23:59", sort_order: 2},
      %{code: "tech", name: "Tech team", emoji: "💻",
        start_time: "09:00", late_after_time: "09:15", end_time: "18:00", sort_order: 3},
      %{code: "ops", name: "Ops team", emoji: "📊",
        start_time: "09:00", late_after_time: "09:15", end_time: "18:00", sort_order: 4}
    ]

    Enum.each(defaults, fn d ->
      attrs = Map.merge(d, %{company_id: company_id, active: true, inserted_at: now, updated_at: now})

      # Idempotent — only insert if a row for this (company, code)
      # doesn't already exist. Lets us re-run this safely without
      # tripping the unique index.
      unless Repo.exists?(
               from s in Shift,
                 where: s.company_id == ^company_id and s.code == ^d.code
             ) do
        %Shift{} |> Shift.changeset(attrs) |> Repo.insert!()
      end
    end)
  end

  defp stringify(%{} = m) do
    m
    |> Enum.map(fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
    |> Enum.reject(fn {k, _} -> k in ["__meta__", "__struct__"] end)
    |> Map.new()
  end

  # ───────────────────────────────────────────────────────────────────
  # Event shifts — one-day-only shifts with explicitly assigned
  # employees. Per Shashank 2026-05-28: the owner needs to spin up a
  # special-event shift ("Catering 10–7 on Saturday, these 8 staff")
  # without disturbing the regular AM/PM definitions. Tomorrow the
  # default shifts resume automatically (the per-day override falls
  # off the next day).
  #
  # Implementation: an event shift is a row in `shifts` with
  # `event_date` set. Per-employee participation rides on the existing
  # `shift_overrides` table — so the snapshot, late-detection, and
  # check-in flows that already respect overrides pick up the new
  # times with zero further wiring.
  # ───────────────────────────────────────────────────────────────────

  @doc """
  Event shifts for the scope's company between `from` and `to`
  (inclusive). Each map carries the shift itself plus the list of
  employee_ids assigned via shift_overrides for that date.

  Used by the Teams page to render "upcoming event shifts" so the
  owner can see/edit/delete the special days they've set up.
  """
  def list_event_shifts(%Scope{} = scope, %Date{} = from, %Date{} = to) do
    company_id = Scope.company_id(scope)

    shifts =
      Repo.all(
        from s in Shift,
          where:
            s.company_id == ^company_id and not is_nil(s.event_date) and
              s.event_date >= ^from and s.event_date <= ^to and s.active == true,
          order_by: [asc: s.event_date, asc: s.start_time]
      )

    if shifts == [] do
      []
    else
      codes = Enum.map(shifts, & &1.code)

      # (code, date) → [employee_id] map. We key on both because the
      # same event code is also keyed by date; pairing is paranoia
      # against a stray override that points at an event code for a
      # different date (shouldn't happen, but the schema doesn't FK
      # the pair).
      participants_by_key =
        Repo.all(
          from o in ShiftOverride,
            where: o.shift in ^codes,
            select: {o.shift, o.date, o.employee_id}
        )
        |> Enum.group_by(
          fn {code, date, _} -> {code, date} end,
          fn {_, _, emp_id} -> emp_id end
        )

      Enum.map(shifts, fn s ->
        %{
          shift: s,
          employee_ids: Map.get(participants_by_key, {s.code, s.event_date}, [])
        }
      end)
    end
  end

  @doc """
  Atomically create a one-day event shift + per-employee day overrides.
  Admin-only. Returns `{:ok, shift}` or `{:error, reason}`.

  Required attrs (string- or atom-keyed):
    * `event_date`        — %Date{}
    * `name`              — display label, e.g. "Catering Saturday"
    * `start_time`        — "HH:MM" 24h
    * `end_time`          — "HH:MM" 24h
    * `employee_ids`      — list of int

  Optional:
    * `late_after_time`   — defaults to start_time + 15 min
    * `emoji`             — defaults to "🎉"

  The generated shift `code` is internal: `event_YYYYMMDD_<4 hex>`.
  Existing overrides on the same (employee, date) are replaced — the
  event-shift assignment wins, by design (the owner is intentionally
  overriding any prior per-day move).
  """
  def create_event_shift(%Scope{} = scope, attrs) do
    unless Scope.admin?(scope), do: raise("admin_only")
    company_id = Scope.company_id(scope)

    attrs = stringify(attrs)
    event_date = attrs["event_date"]
    employee_ids = attrs["employee_ids"] || []
    start_time = attrs["start_time"]

    cond do
      not match?(%Date{}, event_date) ->
        {:error, "event_date must be a Date"}

      not (is_binary(start_time) and is_binary(attrs["end_time"])) ->
        {:error, "start_time and end_time are required (HH:MM)"}

      not is_list(employee_ids) or employee_ids == [] ->
        {:error, "at least one employee must be assigned"}

      true ->
        code = generate_event_code(event_date)
        late_after = attrs["late_after_time"] || derive_late_after(start_time)

        shift_attrs = %{
          "company_id" => company_id,
          "code" => code,
          "name" => attrs["name"] || "Event #{Date.to_string(event_date)}",
          "emoji" => attrs["emoji"] || "🎉",
          "start_time" => start_time,
          "late_after_time" => late_after,
          "end_time" => attrs["end_time"],
          "active" => true,
          "event_date" => event_date,
          # Optional per-event snapshot fire times (HH:MM IST). NULL ⇒
          # EventSnapshotCron falls back to start_time + 1h / end_time + 1h.
          "check_in_snapshot_at" => normalize_hhmm(attrs["check_in_snapshot_at"]),
          "check_out_snapshot_at" => normalize_hhmm(attrs["check_out_snapshot_at"]),
          # Event shifts pushed far down the sort order so they never
          # appear above the recurring shifts even if filtering breaks.
          "sort_order" => 10_000
        }

        Repo.transaction(fn ->
          case %Shift{} |> Shift.changeset(shift_attrs) |> Repo.insert() do
            {:ok, shift} ->
              now =
                DateTime.utc_now()
                |> DateTime.truncate(:second)

              # Upsert overrides — replace any existing one for the
              # same (employee, date) so the event assignment wins.
              rows =
                Enum.map(employee_ids, fn emp_id ->
                  %{
                    employee_id: emp_id,
                    date: event_date,
                    shift: code,
                    inserted_at: now,
                    updated_at: now
                  }
                end)

              Repo.insert_all(ShiftOverride, rows,
                on_conflict: {:replace, [:shift, :updated_at]},
                conflict_target: [:employee_id, :date]
              )

              shift

            {:error, cs} ->
              Repo.rollback(cs)
          end
        end)
    end
  end

  @doc """
  Soft-delete an event shift: mark its row inactive AND remove all
  per-employee overrides pointing at it for its event_date. Returns
  `{:ok, shift}` or `{:error, :not_found | :not_event_shift}`.
  Admin-only.
  """
  def delete_event_shift(%Scope{} = scope, id) do
    unless Scope.admin?(scope), do: raise("admin_only")
    company_id = Scope.company_id(scope)

    case Repo.get_by(Shift, id: id, company_id: company_id) do
      nil ->
        {:error, :not_found}

      %Shift{event_date: nil} ->
        # Recurring shift — must go through delete_shift/2, not here.
        {:error, :not_event_shift}

      %Shift{} = shift ->
        Repo.transaction(fn ->
          Repo.delete_all(
            from o in ShiftOverride,
              where: o.shift == ^shift.code and o.date == ^shift.event_date
          )

          shift
          |> Ecto.Changeset.change(active: false)
          |> Repo.update!()
        end)
    end
  end

  # ───────────────────────── private helpers ─────────────────────────

  defp generate_event_code(%Date{year: y, month: m, day: d}) do
    pad = &String.pad_leading(Integer.to_string(&1), 2, "0")
    date_compact = "#{y}#{pad.(m)}#{pad.(d)}"
    rand = :crypto.strong_rand_bytes(2) |> Base.encode16(case: :lower)
    "event_#{date_compact}_#{rand}"
  end

  # start_time + 15 min, wrapping past 23:59 just back to start_time
  # (shouldn't happen for any realistic shift but cheap to guard).
  defp derive_late_after(start_time) when is_binary(start_time) do
    case String.split(start_time, ":") do
      [h, m] ->
        with {hi, ""} <- Integer.parse(h),
             {mi, ""} <- Integer.parse(m) do
          total = hi * 60 + mi + 15

          if total >= 24 * 60 do
            start_time
          else
            hh = div(total, 60)
            mm = rem(total, 60)
            pad = &String.pad_leading(Integer.to_string(&1), 2, "0")
            "#{pad.(hh)}:#{pad.(mm)}"
          end
        else
          _ -> start_time
        end

      _ ->
        start_time
    end
  end

  defp derive_late_after(_), do: "00:00"

  # Coerce an optional HH:MM picker value into either a clean HH:MM
  # string or nil. Empty / whitespace / unparseable inputs become nil
  # so the cron's fallback path kicks in (start + 1h / end + 1h).
  defp normalize_hhmm(nil), do: nil

  defp normalize_hhmm(s) when is_binary(s) do
    trimmed = String.trim(s)

    cond do
      trimmed == "" -> nil
      Regex.match?(~r/^([01]?\d|2[0-3]):[0-5]\d$/, trimmed) -> trimmed
      true -> trimmed
    end
  end

  defp normalize_hhmm(_), do: nil
end
