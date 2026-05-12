defmodule Payroll.Tax.Calculator do
  @moduledoc """
  Indian income-tax computation for salaried employees.

  Supports both regimes for FY 2025-26 / AY 2026-27:

  • New regime (default): wider slabs, no chapter-VI-A deductions, ₹75,000
    standard deduction, full 87A rebate up to taxable income of ₹7,00,000.

  • Old regime: tighter slabs, allows 80C/80D/HRA-exemption etc., ₹50,000
    standard deduction, 87A rebate up to ₹5,00,000.

  Both regimes have a 4% Health & Education cess on top of income tax.
  """

  @new_regime_slabs [
    {400_000, 0.00},
    {800_000, 0.05},
    {1_200_000, 0.10},
    {1_600_000, 0.15},
    {2_000_000, 0.20},
    {2_400_000, 0.25},
    {nil, 0.30}
  ]

  @old_regime_slabs [
    {250_000, 0.00},
    {500_000, 0.05},
    {1_000_000, 0.20},
    {nil, 0.30}
  ]

  @new_regime_std_deduction 75_000
  @old_regime_std_deduction 50_000
  @new_regime_87a_limit 700_000
  @old_regime_87a_limit 500_000

  # Chapter VI-A caps used in old regime
  @cap_80c 150_000
  @cap_80d_self 25_000
  @cap_80d_parents 50_000
  @cap_80ccd_1b 50_000
  @cap_80e :unlimited
  @cap_80g :unlimited
  @cap_80tta 10_000

  @doc """
  Compute the full annual tax breakdown for both regimes.

  Inputs:
    annual_gross — integer ₹ (sum of yearly earnings, before any tax/deductions)
    declarations — list of %{section, amount} maps from the IT declaration

  Returns: %{new: regime_result, old: regime_result, recommendation: :new | :old}
  """
  def compute(annual_gross, declarations \\ [])

  def compute(annual_gross, declarations) when is_integer(annual_gross) do
    new_regime = compute_for(:new, annual_gross, declarations)
    old_regime = compute_for(:old, annual_gross, declarations)

    recommendation =
      if new_regime.net_in_hand >= old_regime.net_in_hand, do: :new, else: :old

    %{
      new: new_regime,
      old: old_regime,
      recommendation: recommendation,
      annual_gross: annual_gross
    }
  end

  def compute(annual_gross, decls) when is_binary(annual_gross) do
    case Integer.parse(annual_gross) do
      {n, _} -> compute(n, decls)
      :error -> compute(0, decls)
    end
  end

  def compute(%Decimal{} = annual_gross, decls) do
    annual_gross |> Decimal.round(0) |> Decimal.to_integer() |> compute(decls)
  end

  # ----- Per-regime computation -----

  defp compute_for(regime, annual_gross, declarations) do
    {std_ded, slabs, rebate_limit} =
      case regime do
        :new -> {@new_regime_std_deduction, @new_regime_slabs, @new_regime_87a_limit}
        :old -> {@old_regime_std_deduction, @old_regime_slabs, @old_regime_87a_limit}
      end

    chapter_via = chapter_via_deductions(regime, declarations)
    hra_exemption = hra_exemption(regime, declarations)

    # Taxable income = gross − std deduction − HRA exemption − Chapter VI-A
    taxable =
      max(0, annual_gross - std_ded - hra_exemption - chapter_via.total)

    income_tax = apply_slabs(taxable, slabs)
    rebate = if taxable <= rebate_limit, do: income_tax, else: 0

    income_tax_after_rebate = max(0, income_tax - rebate)
    cess = round(income_tax_after_rebate * 0.04)
    total_tax = income_tax_after_rebate + cess
    monthly_tds = round(total_tax / 12)

    annual_in_hand = annual_gross - total_tax
    monthly_in_hand = round(annual_in_hand / 12)
    monthly_gross = round(annual_gross / 12)

    %{
      regime: regime,
      annual_gross: annual_gross,
      monthly_gross: monthly_gross,
      standard_deduction: std_ded,
      hra_exemption: hra_exemption,
      chapter_via: chapter_via,
      taxable_income: taxable,
      tax_before_rebate: income_tax,
      rebate_87a: rebate,
      tax_after_rebate: income_tax_after_rebate,
      cess: cess,
      total_tax: total_tax,
      monthly_tds: monthly_tds,
      net_in_hand: annual_in_hand,
      net_in_hand_monthly: monthly_in_hand,
      slab_breakup: slab_breakup(taxable, slabs)
    }
  end

  # ----- Slab math -----

  defp apply_slabs(taxable, slabs) do
    {tax, _} =
      Enum.reduce(slabs, {0, 0}, fn {ceiling, rate}, {tax_acc, prev} ->
        cond do
          taxable <= prev ->
            {tax_acc, prev}

          is_nil(ceiling) ->
            slice = taxable - prev
            {tax_acc + round(slice * rate), taxable}

          taxable <= ceiling ->
            slice = taxable - prev
            {tax_acc + round(slice * rate), taxable}

          true ->
            slice = ceiling - prev
            {tax_acc + round(slice * rate), ceiling}
        end
      end)

    tax
  end

  defp slab_breakup(taxable, slabs) do
    {rows, _} =
      Enum.reduce(slabs, {[], 0}, fn {ceiling, rate}, {rows, prev} ->
        cond do
          taxable <= prev ->
            {rows ++ [%{from: prev, to: ceiling, rate: rate, taxable_in_slab: 0, tax: 0}], prev}

          is_nil(ceiling) ->
            slice = taxable - prev
            tax = round(slice * rate)
            {rows ++ [%{from: prev, to: nil, rate: rate, taxable_in_slab: slice, tax: tax}], taxable}

          taxable <= ceiling ->
            slice = taxable - prev
            tax = round(slice * rate)
            {rows ++ [%{from: prev, to: ceiling, rate: rate, taxable_in_slab: slice, tax: tax}],
             taxable}

          true ->
            slice = ceiling - prev
            tax = round(slice * rate)
            {rows ++ [%{from: prev, to: ceiling, rate: rate, taxable_in_slab: slice, tax: tax}],
             ceiling}
        end
      end)

    rows
  end

  # ----- Chapter VI-A deductions (Old regime only; New regime ignores these) -----

  defp chapter_via_deductions(:new, _decls) do
    %{total: 0, items: []}
  end

  defp chapter_via_deductions(:old, decls) do
    grouped =
      Enum.reduce(decls, %{}, fn %{section: sec, amount: amt}, acc ->
        sec = String.upcase(to_string(sec || ""))
        amt = to_int(amt)
        Map.update(acc, sec, amt, &(&1 + amt))
      end)

    items =
      Enum.map(grouped, fn {sec, amount} -> apply_cap(sec, amount) end)
      |> Enum.reject(&is_nil/1)
      # Drop HRA from chapter-VI-A — it's handled separately via salary exemption.
      |> Enum.reject(fn %{section: s} -> String.upcase(s) == "HRA" end)

    total = Enum.reduce(items, 0, fn %{allowed: a}, acc -> acc + a end)
    %{total: total, items: items}
  end

  defp apply_cap(section, claimed) do
    {cap, label} =
      case section do
        "80C" -> {@cap_80c, "Section 80C — investments / insurance / EPF / etc."}
        "80CCD(1B)" -> {@cap_80ccd_1b, "Section 80CCD(1B) — NPS additional"}
        "80D" -> {@cap_80d_self, "Section 80D — health insurance (self)"}
        "80D-PARENTS" -> {@cap_80d_parents, "Section 80D — parents' health insurance"}
        "80E" -> {@cap_80e, "Section 80E — education loan interest"}
        "80G" -> {@cap_80g, "Section 80G — donations"}
        "80TTA" -> {@cap_80tta, "Section 80TTA — savings interest"}
        _ -> {nil, section}
      end

    cond do
      is_nil(cap) ->
        %{section: section, label: label, claimed: claimed, allowed: claimed, cap: nil}

      cap == :unlimited ->
        %{section: section, label: label, claimed: claimed, allowed: claimed, cap: nil}

      true ->
        %{section: section, label: label, claimed: claimed, allowed: min(claimed, cap), cap: cap}
    end
  end

  # ----- HRA -----

  defp hra_exemption(:new, _), do: 0

  defp hra_exemption(:old, decls) do
    Enum.reduce(decls, 0, fn %{section: sec, amount: amt}, acc ->
      if String.upcase(to_string(sec || "")) == "HRA", do: acc + to_int(amt), else: acc
    end)
  end

  # ----- helpers -----

  defp to_int(v) when is_integer(v), do: v
  defp to_int(%Decimal{} = d), do: Decimal.to_integer(Decimal.round(d, 0))

  defp to_int(v) when is_binary(v) do
    case Integer.parse(v) do
      {n, _} -> n
      :error -> 0
    end
  end

  defp to_int(_), do: 0
end
