defmodule Thn.Candidates do
  @moduledoc "Candidate profiles + work experience."
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Candidates.{CandidateProfile, CandidateExperience, Document}

  def get_profile_by_user(user_id) do
    CandidateProfile
    |> where([p], p.user_id == ^user_id)
    |> preload([:college, :location_city, experiences: :department])
    |> Repo.one()
  end

  def get_or_create_profile(user_id) do
    case get_profile_by_user(user_id) do
      nil ->
        %CandidateProfile{}
        |> CandidateProfile.changeset(%{user_id: user_id})
        |> Repo.insert()

      profile ->
        {:ok, profile}
    end
  end

  def update_profile(%CandidateProfile{} = p, attrs) do
    p
    |> CandidateProfile.changeset(attrs)
    |> Repo.update()
  end

  def update_resume(%CandidateProfile{} = p, url), do: update_profile(p, %{resume_url: url})
  def update_picture(%CandidateProfile{} = p, url), do: update_profile(p, %{profile_pic_url: url})

  # ── Experiences ─────────────────────────────────────────
  def list_experiences(profile_id) do
    CandidateExperience
    |> where([e], e.candidate_profile_id == ^profile_id)
    |> order_by([e], desc: e.start_date)
    |> Repo.all()
  end

  def get_experience(id), do: Repo.get(CandidateExperience, id)

  def create_experience(attrs) do
    %CandidateExperience{}
    |> CandidateExperience.changeset(attrs)
    |> Repo.insert()
  end

  def update_experience(%CandidateExperience{} = e, attrs) do
    e |> CandidateExperience.changeset(attrs) |> Repo.update()
  end

  def delete_experience(%CandidateExperience{} = e), do: Repo.delete(e)

  # ── Documents ─────────────────────────────────────────
  def list_documents(user_id) do
    Document
    |> where([d], d.user_id == ^user_id)
    |> order_by([d], desc: d.inserted_at)
    |> Repo.all()
  end

  def get_document!(id), do: Repo.get!(Document, id)

  def create_document(attrs), do: %Document{} |> Document.changeset(attrs) |> Repo.insert()

  def delete_document(%Document{} = d), do: Repo.delete(d)
end
