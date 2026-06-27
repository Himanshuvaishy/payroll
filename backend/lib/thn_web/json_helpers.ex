defmodule ThnWeb.JSONHelpers do
  @moduledoc "Shared JSON serializers — used by inline controller renders."

  def user(nil), do: nil

  def user(u) do
    %{
      id: u.id,
      phone: u.phone,
      email: u.email,
      name: u.name,
      roles: u.roles,
      active_role: u.active_role,
      role: u.active_role,
      active: u.active,
      last_login_at: u.last_login_at
    }
  end

  def city(nil), do: nil
  def city(c) do
    %{id: c.id, name: c.name, slug: c.slug, state: c.state, image_url: c.image_url, position: c.position}
  end

  def department(nil), do: nil
  def department(d) do
    %{
      id: d.id,
      name: d.name,
      slug: d.slug,
      icon_emoji: d.icon_emoji,
      description: d.description,
      position: d.position
    }
  end

  def college(nil), do: nil
  def college(c) do
    %{
      id: c.id,
      name: c.name,
      slug: c.slug,
      address: c.address,
      website_url: c.website_url,
      logo_url: c.logo_url,
      verified: c.verified,
      city: maybe_assoc(c, :city, &city/1)
    }
  end

  def company(nil), do: nil
  def company(c) do
    %{
      id: c.id,
      name: c.name,
      slug: c.slug,
      type: c.type,
      industry: Map.get(c, :industry),
      state: Map.get(c, :state),
      city_text: Map.get(c, :city_text),
      logo_url: c.logo_url,
      banner_url: c.banner_url,
      description: c.description,
      website: c.website,
      address: c.address,
      size: c.size,
      contact_email: Map.get(c, :contact_email),
      contact_phone: Map.get(c, :contact_phone),
      linkedin_url: Map.get(c, :linkedin_url),
      instagram_url: Map.get(c, :instagram_url),
      google_maps_url: Map.get(c, :google_maps_url),
      verified: c.verified,
      status: c.status,
      approval_status: Map.get(c, :approval_status),
      city: maybe_assoc(c, :city, &city/1)
    }
  end

  def job(nil), do: nil
  def job(j) do
    %{
      id: j.id,
      title: j.title,
      slug: j.slug,
      role_type: j.role_type,
      hiring_type: Map.get(j, :hiring_type) || j.role_type,
      description: j.description,
      requirements: j.requirements,
      benefits: j.benefits,
      location_text: Map.get(j, :location_text),
      duration_label: Map.get(j, :duration_label),
      shift_timing: Map.get(j, :shift_timing),
      weekly_off: Map.get(j, :weekly_off),
      salary_min: j.salary_min,
      salary_max: j.salary_max,
      salary_period: j.salary_period,
      experience_min: j.experience_min,
      experience_max: j.experience_max,
      openings: j.openings,
      status: j.status,
      published_at: j.published_at,
      expires_at: j.expires_at,
      application_deadline: j.application_deadline,
      views_count: j.views_count,
      apply_started_count: Map.get(j, :apply_started_count) || 0,
      department_other: Map.get(j, :department_other),
      city_other: Map.get(j, :city_other),
      experience_text: Map.get(j, :experience_text),
      attachments:
        case Map.get(j, :attachments) do
          %{"items" => items} when is_list(items) -> items
          _ -> []
        end,
      # External Google Form + its responses-sheet links, stored in the
      # attachments map (no schema change). Per Himanshu 2026-06-25.
      google_form_url:
        case Map.get(j, :attachments) do
          %{"google_form_url" => u} -> u
          _ -> nil
        end,
      responses_url:
        case Map.get(j, :attachments) do
          %{"responses_url" => u} -> u
          _ -> nil
        end,
      company: maybe_assoc(j, :company, &company/1),
      city: maybe_assoc(j, :city, &city/1),
      department: maybe_assoc(j, :department, &department/1),
      screening_questions:
        maybe_assoc(j, :screening_questions, fn list ->
          list |> Enum.sort_by(& &1.position) |> Enum.map(&screening_question/1)
        end)
    }
  end

  def screening_question(nil), do: nil
  def screening_question(q) do
    %{
      id: q.id,
      question: q.question,
      question_type: Map.get(q, :question_type) || "short_text",
      options: Map.get(q, :options) || [],
      required: q.required,
      position: q.position
    }
  end

  def application_answer(nil), do: nil
  def application_answer(a) do
    %{
      id: a.id,
      answer: a.answer,
      screening_question: maybe_assoc(a, :screening_question, &screening_question/1)
    }
  end

  def admin_action(nil), do: nil
  def admin_action(a) do
    %{
      id: a.id,
      action: a.action,
      target_type: a.target_type,
      target_id: a.target_id,
      before: a.before,
      after: a.after,
      reason: a.reason,
      occurred_at: a.occurred_at,
      admin: maybe_assoc(a, :admin_user, &user/1),
      impersonating: maybe_assoc(a, :impersonating_user, &user/1)
    }
  end

  def institute(nil), do: nil
  def institute(i) do
    %{
      id: i.id,
      name: i.name,
      address: i.address,
      city: i.city,
      state: i.state,
      phones: i.phones || [],
      emails: i.emails || [],
      comments: i.comments,
      category: i.category || "culinary",
      inserted_at: i.inserted_at,
      updated_at: i.updated_at
    }
  end

  def interview(nil), do: nil
  def interview(iv) do
    %{
      id: iv.id,
      scheduled_at: iv.scheduled_at,
      duration_min: iv.duration_min,
      mode: iv.mode,
      location: iv.location,
      notes: iv.notes,
      status: iv.status,
      inserted_at: iv.inserted_at,
      application: maybe_assoc(iv, :application, &application/1)
    }
  end

  def candidate_document(nil), do: nil
  def candidate_document(d) do
    %{
      id: d.id,
      name: d.name,
      doc_type: d.doc_type,
      url: d.url,
      inserted_at: d.inserted_at
    }
  end

  def company_member(nil), do: nil
  def company_member(m) do
    %{
      id: m.id,
      membership_role: m.membership_role,
      inserted_at: m.inserted_at,
      user: maybe_assoc(m, :user, &user/1)
    }
  end

  def wa_template(nil), do: nil
  def wa_template(t) do
    %{
      id: t.id,
      key: t.key,
      title: t.title,
      body: t.body,
      inserted_at: t.inserted_at,
      updated_at: t.updated_at
    }
  end

  def application(nil), do: nil
  def application(a) do
    %{
      id: a.id,
      status: a.status,
      cover_letter: a.cover_letter,
      resume_url_snapshot: a.resume_url_snapshot,
      status_updated_at: a.status_updated_at,
      seen_at: a.seen_at,
      notes: Map.get(a, :notes),
      inserted_at: a.inserted_at,
      # Exposed so the notes editor can do optimistic-lock compare-and-swap
      # — the client passes this back as `expected_updated_at` on save.
      updated_at: Map.get(a, :updated_at),
      job: maybe_assoc(a, :job, &job/1),
      candidate: maybe_assoc(a, :candidate, &user/1),
      candidate_summary:
        case maybe_assoc(a, :candidate, & &1) do
          nil -> nil
          u ->
            p = maybe_assoc(u, :candidate_profile, & &1)
            %{
              years_experience: p && p.years_experience,
              city: p && maybe_assoc(p, :location_city, & &1.name)
            }
        end,
      answers:
        maybe_assoc(a, :answers, fn list -> Enum.map(list, &application_answer/1) end)
    }
  end

  def candidate_profile(nil), do: nil
  def candidate_profile(p) do
    %{
      id: p.id,
      headline: p.headline,
      bio: p.bio,
      dob: p.dob,
      gender: p.gender,
      resume_url: p.resume_url,
      profile_pic_url: p.profile_pic_url,
      years_experience: p.years_experience,
      expected_salary_min: p.expected_salary_min,
      expected_salary_max: p.expected_salary_max,
      available_from: p.available_from,
      languages: p.languages,
      skills: p.skills,
      status: p.status,
      college_other: Map.get(p, :college_other),
      location_city_other: Map.get(p, :location_city_other),
      college: maybe_assoc(p, :college, &college/1),
      location_city: maybe_assoc(p, :location_city, &city/1),
      experiences: maybe_assoc(p, :experiences, fn list -> Enum.map(list, &experience/1) end)
    }
  end

  def experience(nil), do: nil
  def experience(e) do
    %{
      id: e.id,
      company_name: e.company_name,
      role: e.role,
      start_date: e.start_date,
      end_date: e.end_date,
      current: e.current,
      description: e.description,
      department: maybe_assoc(e, :department, &department/1)
    }
  end

  def employer_profile(nil), do: nil
  def employer_profile(p) do
    %{
      id: p.id,
      title: p.title,
      can_post_jobs: p.can_post_jobs,
      can_view_applicants: p.can_view_applicants,
      is_primary: p.is_primary,
      company: maybe_assoc(p, :company, &company/1)
    }
  end

  defp maybe_assoc(struct, key, fun) do
    case Map.get(struct, key) do
      %Ecto.Association.NotLoaded{} -> nil
      nil -> nil
      list when is_list(list) -> fun.(list)
      other -> fun.(other)
    end
  end
end
