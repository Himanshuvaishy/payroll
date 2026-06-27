defmodule Thn.Institutes do
  @moduledoc """
  Culinary schools / IHMs directory. Employer-editable with a duplicate-name
  guard at insert time so we don't end up with two "IHM Pusa" entries.
  """
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Institutes.Institute

  def list(opts \\ []) do
    Institute
    |> maybe_search(opts[:q])
    |> maybe_filter(:state, opts[:state])
    |> maybe_filter(:city, opts[:city])
    |> maybe_filter(:category, opts[:category])
    |> order_by([i], asc: i.name)
    |> Repo.all()
  end

  @doc "Distinct categories present in the directory (for the picklist + tabs)."
  def categories do
    Institute
    |> where([i], not is_nil(i.category) and i.category != "")
    |> distinct(true)
    |> select([i], i.category)
    |> order_by([i], asc: i.category)
    |> Repo.all()
  end

  def get(id), do: Repo.get(Institute, id)

  @doc """
  Look up by exact (case-insensitive) name. Used by `create` to short-circuit
  the unique constraint with a friendlier 409 instead of a 422 changeset error.
  """
  def get_by_name(name) when is_binary(name) do
    n = String.downcase(String.trim(name))
    Repo.one(from i in Institute, where: fragment("lower(?) = ?", i.name, ^n))
  end

  def create(attrs, created_by_user_id \\ nil) do
    attrs = Map.put(attrs, "created_by_user_id", created_by_user_id)

    case get_by_name(attrs["name"] || "") do
      nil ->
        %Institute{}
        |> Institute.changeset(attrs)
        |> Repo.insert()

      %Institute{} = existing ->
        {:error, {:duplicate, existing}}
    end
  end

  def update(%Institute{} = institute, attrs) do
    institute
    |> Institute.changeset(attrs)
    |> Repo.update()
  end

  def delete(%Institute{} = institute), do: Repo.delete(institute)

  @doc """
  Insert OR merge by name. The de-dup rule that this whole feature was
  designed around:

  * If an institute with the same (case-insensitive) name already exists,
    merge the incoming contacts into it — new phones/emails are appended
    (unique), missing fields (address/city/state/comments) get filled, and
    existing fields are kept as-is.
  * Otherwise insert a fresh row.

  Returns `{:ok, %Institute{}, :inserted | :merged}` so callers can show
  meaningful counts after a batch import.

  Use this from any place that ingests external data (CSV/PDF/manual paste)
  so the contact list grows monotonically without breeding duplicates.
  """
  def upsert_by_name(attrs, created_by_user_id \\ nil) when is_map(attrs) do
    name = attrs["name"] || attrs[:name] || ""

    case get_by_name(name) do
      nil ->
        attrs
        |> Map.put("created_by_user_id", created_by_user_id)
        |> then(fn a -> Institute.changeset(%Institute{}, a) end)
        |> Repo.insert()
        |> case do
          {:ok, inst} -> {:ok, inst, :inserted}
          err -> err
        end

      %Institute{} = existing ->
        merged = merge_attrs(existing, attrs)

        existing
        |> Institute.changeset(merged)
        |> Repo.update()
        |> case do
          {:ok, inst} -> {:ok, inst, :merged}
          err -> err
        end
    end
  end

  @doc """
  Smart upsert — same as `upsert_by_name/2` but additionally looks for a
  fuzzy match (acronym + token overlap, or strong token containment)
  before inserting. Use this for bulk imports where the source data
  may name the same school differently than what's already in the DB.

  Order of resolution:
    1. Exact case-insensitive match → merge.
    2. Fuzzy match via `find_similar/2` → merge.
    3. Otherwise → insert.
  """
  def upsert_smart(attrs, created_by_user_id \\ nil) when is_map(attrs) do
    name = attrs["name"] || attrs[:name] || ""

    case get_by_name(name) || find_similar(name) do
      nil ->
        attrs
        |> Map.put("created_by_user_id", created_by_user_id)
        |> then(fn a -> Institute.changeset(%Institute{}, a) end)
        |> Repo.insert()
        |> case do
          {:ok, inst} -> {:ok, inst, :inserted}
          err -> err
        end

      %Institute{} = existing ->
        merged = merge_attrs(existing, attrs)

        existing
        |> Institute.changeset(merged)
        |> Repo.update()
        |> case do
          {:ok, inst} -> {:ok, inst, :merged}
          err -> err
        end
    end
  end

  # Hospitality-specific stopwords — words that appear in lots of institute
  # names but don't distinguish one school from another.
  @stopwords MapSet.new(~w(
    the of and a an for in at on to school institute college university
    academy management hospitality hotel hotels culinary arts catering
    technology training centre center campus india department graduate
    education studies sciences nutrition mgmt
  ))

  @doc """
  Find an existing institute whose name probably refers to the same school.

  The rule (intentionally a *short* heuristic — we'd rather miss a dup and
  let the admin merge it manually than wrongly fuse two different schools):

    (a) Shared acronym (≥ 3 chars) AND ≥ 1 shared non-stopword token AND
        either containment or Jaccard ≥ 0.5  — handles `IHM Bengaluru` vs
        `Institute of Hotel Management (IHM) - Bengaluru`.

    OR

    (b) No acronym signal needed, but tokens of one name are a subset of
        the other with ≥ 2 shared non-stopword tokens — handles
        `Amity School of Hospitality` vs `Amity School of Hospitality -
        Amity University, Gurgaon`.

  Returns the first existing %Institute{} matched, or nil.
  """
  def find_similar(name) when is_binary(name) do
    incoming_tokens = distinctive_tokens(name)
    incoming_acronyms = MapSet.new(extract_acronyms(name))

    Repo.all(Institute)
    |> Enum.find(fn cand -> similar?(name, incoming_tokens, incoming_acronyms, cand) end)
  end

  def find_similar(_), do: nil

  defp similar?(_name, in_tokens, _in_ac, %Institute{name: cand_name}) when in_tokens == nil or cand_name == nil,
    do: false

  defp similar?(name, in_tokens, in_acronyms, cand) do
    cand_tokens = distinctive_tokens(cand.name)
    cand_acronyms = MapSet.new(extract_acronyms(cand.name))

    shared_acronyms = MapSet.intersection(in_acronyms, cand_acronyms)
    shared_tokens = MapSet.intersection(in_tokens, cand_tokens)
    containment =
      (MapSet.size(in_tokens) > 0 and MapSet.subset?(in_tokens, cand_tokens)) or
        (MapSet.size(cand_tokens) > 0 and MapSet.subset?(cand_tokens, in_tokens))
    jaccard =
      case MapSet.size(MapSet.union(in_tokens, cand_tokens)) do
        0 -> 0.0
        u -> MapSet.size(shared_tokens) / u
      end

    cond do
      # Rule (a): acronym + at least one distinctive token in common + decent overlap.
      MapSet.size(shared_acronyms) > 0 and MapSet.size(shared_tokens) >= 1 and
          (containment or jaccard >= 0.5) ->
        # Belt-and-braces: refuse to merge things like "IHM Bengaluru" with
        # "IHM Goa" — they share the IHM acronym but their distinctive tokens
        # disagree. Require that EVERY distinctive token in the smaller side
        # appears in the larger side. (This is just containment, stated
        # explicitly so the rule reads as we intend.)
        containment

      # Rule (b): no acronym signal needed if there's strong containment with
      # at least 2 distinctive tokens.
      MapSet.size(shared_tokens) >= 2 and containment ->
        # Same protection: differing distinctive tokens kills the match.
        # (Containment already ensures one side has all the other's tokens.)
        # Skip if `name` is much longer than `cand` AND `cand` is generic
        # (e.g. cand_tokens has only stopword-adjacent fluff).
        MapSet.size(cand_tokens) >= 2 or MapSet.size(in_tokens) >= 2

      true ->
        false
    end and String.downcase(name) != String.downcase(cand.name)
  end

  # Tokens used for matching: lowercase, alphanumerics, strip stopwords and
  # anything shorter than 3 chars.
  defp distinctive_tokens(name) do
    name
    |> String.downcase()
    |> String.replace(~r/\([^)]*\)/, " ")
    |> String.replace(~r/[^a-z0-9 ]/, " ")
    |> String.split()
    |> Enum.reject(&(MapSet.member?(@stopwords, &1) or String.length(&1) < 3))
    |> MapSet.new()
  end

  # Acronyms: parenthesised tokens, OR all-caps runs in the original string
  # of length ≥ 3.
  defp extract_acronyms(name) do
    parens =
      Regex.scan(~r/\(([^)]+)\)/, name)
      |> Enum.map(fn [_, inner] -> inner end)
      |> Enum.flat_map(&String.split(&1, ~r/[\/,]/))
      |> Enum.map(&String.trim/1)

    caps = Regex.scan(~r/\b([A-Z]{3,})\b/, name) |> Enum.map(fn [_, w] -> w end)

    (parens ++ caps)
    |> Enum.map(&String.downcase/1)
    |> Enum.reject(&(&1 == "" or String.length(&1) < 3))
    |> Enum.uniq()
  end

  @doc """
  Explicit two-row merge — used by the "Merge into…" UI button. Appends
  contacts from `drop` into `keep`, then deletes `drop`. Returns the
  updated `keep` row.
  """
  def merge_pair(%Institute{} = keep, %Institute{} = drop) when keep.id == drop.id,
    do: {:error, :same_row}

  def merge_pair(%Institute{} = keep, %Institute{} = drop) do
    attrs = %{
      "phones" => Enum.uniq((keep.phones || []) ++ (drop.phones || [])),
      "emails" => Enum.uniq((keep.emails || []) ++ (drop.emails || [])),
      "address" => keep.address || drop.address,
      "city" => keep.city || drop.city,
      "state" => keep.state || drop.state,
      "comments" => join_comments(keep.comments, drop.comments)
    }

    Repo.transaction(fn ->
      {:ok, updated} = keep |> Institute.changeset(attrs) |> Repo.update()
      Repo.delete!(drop)
      updated
    end)
  end

  defp join_comments(nil, b), do: b
  defp join_comments(a, nil), do: a
  defp join_comments(a, b) when a == b, do: a
  defp join_comments(a, b), do: "#{a}\n#{b}"

  defp merge_attrs(%Institute{} = existing, attrs) do
    take = fn key ->
      Map.get(attrs, key) || Map.get(attrs, String.to_atom(key))
    end

    # Append uniques for list fields, preserve old non-blank scalar fields.
    %{
      "phones" => Enum.uniq((existing.phones || []) ++ List.wrap(take.("phones") || [])),
      "emails" => Enum.uniq((existing.emails || []) ++ List.wrap(take.("emails") || [])),
      "address" => existing.address || take.("address"),
      "city" => existing.city || take.("city"),
      "state" => existing.state || take.("state"),
      "comments" => merge_text(existing.comments, take.("comments"))
    }
  end

  defp merge_text(nil, b), do: b
  defp merge_text(a, nil), do: a
  defp merge_text(a, ""), do: a
  defp merge_text(a, b) when a == b, do: a
  defp merge_text(a, b), do: "#{a}\n#{b}"

  defp maybe_search(q, nil), do: q
  defp maybe_search(q, ""), do: q

  defp maybe_search(q, search) do
    like = "%" <> String.downcase(search) <> "%"

    where(
      q,
      [i],
      fragment("lower(?) LIKE ?", i.name, ^like) or
        fragment("lower(coalesce(?, '')) LIKE ?", i.city, ^like) or
        fragment("lower(coalesce(?, '')) LIKE ?", i.state, ^like)
    )
  end

  defp maybe_filter(q, _, nil), do: q
  defp maybe_filter(q, _, ""), do: q
  defp maybe_filter(q, field, value), do: where(q, [i], field(i, ^field) == ^value)
end
