"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatDateLong, formatDateTimeLong } from "@/lib/dates";

type City = { id: number; name: string; slug?: string; state?: string };
type Department = { id: number; name: string; slug?: string };

type Job = {
  id: string;
  title: string;
  slug?: string | null;
  status: string;
  role_type?: string | null;
  hiring_type?: string | null;
  description?: string | null;
  requirements?: string | null;
  benefits?: string | null;
  location_text?: string | null;
  duration_label?: string | null;
  shift_timing?: string | null;
  weekly_off?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_period?: string | null;
  experience_min?: number | null;
  experience_max?: number | null;
  experience_text?: string | null;
  openings?: number | null;
  application_deadline?: string | null;
  published_at?: string | null;
  expires_at?: string | null;
  city?: { id: number; name: string } | null;
  department?: { id: number; name: string } | null;
  city_id?: number | null;
  department_id?: number | null;
  applicants_count?: number;
  // Stored inside the job's attachments map (no schema change); the API
  // serializer surfaces them as these top-level fields.
  attachments?: unknown[] | null;
  google_form_url?: string | null;
  responses_url?: string | null;
};

const STATUS_BADGE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  published: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  closed: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  expired: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
};

const ROLE_TYPES = [
  { value: "", label: "—" },
  { value: "full_time", label: "Full-time" },
  { value: "part_time", label: "Part-time" },
  { value: "contract", label: "Contract" },
  { value: "internship", label: "Internship" },
];

// Must match backend Thn.Jobs.Job @salary_periods exactly. Previously
// sent "month" / "year" which the changeset rejected with
// `salary_period: is invalid`. Repro: Om 2026-06-09.
const SALARY_PERIODS = [
  { value: "monthly", label: "Per month" },
  { value: "annual", label: "Per year" },
  { value: "stipend", label: "Stipend (intern)" },
  { value: "hourly", label: "Per hour" },
];

function publicUrl(slug: string | null | undefined): string | null {
  if (!slug) return null;
  return `https://payroll.amigo.gg/ats/jobs/${slug}`;
}

// A job's external Google Form link + its responses-sheet link. Shows an
// in-app editor (no browser prompt) to paste/edit, opens the link in a new
// tab, and supports Remove. Implements the manager's "Form + Responses"
// (Google Forms) idea so applications collected in the sheet are reachable
// straight from the job. Per Himanshu 2026-06-25.
function JobLinkButton({
  label,
  url,
  busy,
  onSet,
}: {
  label: string;
  url?: string | null;
  busy: boolean;
  onSet: (url: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [err, setErr] = useState<string | null>(null);

  function openEditor() {
    setValue(url || "");
    setErr(null);
    setOpen(true);
  }

  function save() {
    const t = value.trim();
    if (t && !t.startsWith("http")) {
      setErr("Please paste a full link starting with https://");
      return;
    }
    onSet(t); // empty string clears the link
    setOpen(false);
  }

  return (
    <>
      {url ? (
        <span className="inline-flex items-center overflow-hidden rounded-lg border border-emerald-300 dark:border-emerald-700">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 hover:bg-emerald-100 dark:hover:bg-emerald-900/40"
          >
            {label} &#8599;
          </a>
          <button
            type="button"
            onClick={openEditor}
            disabled={busy}
            title={`Edit or remove the ${label} link`}
            className="border-l border-emerald-300 dark:border-emerald-700 px-2 py-1.5 text-sm text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 disabled:opacity-50"
          >
            &#9998;
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={openEditor}
          disabled={busy}
          className="rounded-lg border border-dashed border-slate-400 dark:border-slate-600 px-3 py-1.5 text-sm font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
        >
          + {label}
        </button>
      )}

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {label} link
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Paste the {label} URL. Anyone on the team can then open it from this
              job; the responses collect in your linked sheet.
            </p>
            <input
              type="url"
              value={value}
              autoFocus
              onChange={(e) => {
                setValue(e.target.value);
                setErr(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") save();
              }}
              placeholder="https://docs.google.com/..."
              className="mt-3 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            {err && (
              <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{err}</p>
            )}
            <div className="mt-4 flex items-center gap-2">
              {url && (
                <button
                  type="button"
                  onClick={() => {
                    onSet("");
                    setOpen(false);
                  }}
                  disabled={busy}
                  className="rounded-lg border border-rose-300 dark:border-rose-800 px-3 py-2 text-sm font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-900/20 disabled:opacity-50"
                >
                  Remove
                </button>
              )}
              <div className="ml-auto flex gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={save}
                  disabled={busy}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
                >
                  {busy ? "Saving…" : "Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function JobDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  const [job, setJob] = useState<Job | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Edit-form state — populated from job on enter, written back on save
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [requirements, setRequirements] = useState("");
  const [benefits, setBenefits] = useState("");
  const [roleType, setRoleType] = useState("");
  const [hiringType, setHiringType] = useState("");
  const [locationText, setLocationText] = useState("");
  const [cityId, setCityId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [salaryMin, setSalaryMin] = useState("");
  const [salaryMax, setSalaryMax] = useState("");
  const [salaryPeriod, setSalaryPeriod] = useState("month");
  const [experienceMin, setExperienceMin] = useState("");
  const [experienceMax, setExperienceMax] = useState("");
  const [experienceText, setExperienceText] = useState("");
  const [openings, setOpenings] = useState("");
  const [deadline, setDeadline] = useState("");

  const [cities, setCities] = useState<City[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);

  async function reload() {
    setLoading(true);
    try {
      const r = await api<{ data: Job }>(`/ats/employer/jobs/${params.id}`);
      setJob(r.data);
      hydrateEditFields(r.data);
    } catch (e: unknown) {
      const err = e as { body?: { error?: string } };
      setError(err?.body?.error || "Could not load job");
    } finally {
      setLoading(false);
    }
  }

  function hydrateEditFields(j: Job) {
    setTitle(j.title || "");
    setDescription(j.description || "");
    setRequirements(j.requirements || "");
    setBenefits(j.benefits || "");
    setRoleType(j.role_type || "");
    setHiringType(j.hiring_type || "");
    setLocationText(j.location_text || "");
    setCityId(j.city?.id ? String(j.city.id) : j.city_id ? String(j.city_id) : "");
    setDepartmentId(
      j.department?.id
        ? String(j.department.id)
        : j.department_id
          ? String(j.department_id)
          : ""
    );
    setSalaryMin(j.salary_min != null ? String(j.salary_min) : "");
    setSalaryMax(j.salary_max != null ? String(j.salary_max) : "");
    setSalaryPeriod(j.salary_period || "month");
    setExperienceMin(j.experience_min != null ? String(j.experience_min) : "");
    setExperienceMax(j.experience_max != null ? String(j.experience_max) : "");
    setExperienceText(j.experience_text || "");
    setOpenings(j.openings != null ? String(j.openings) : "");
    setDeadline(j.application_deadline ? j.application_deadline.slice(0, 10) : "");
  }

  useEffect(() => {
    void reload();
    api<{ data: City[] }>("/ats/cities")
      .then((r) => setCities(r.data || []))
      .catch(() => setCities([]));
    api<{ data: Department[] }>("/ats/departments")
      .then((r) => setDepartments(r.data || []))
      .catch(() => setDepartments([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  // Attach / change the job's Google Form link or responses-sheet link.
  // Stored in the attachments map (items preserved) so no migration is
  // needed; the serializer returns google_form_url / responses_url.
  async function saveLinks(
    key: "google_form_url" | "responses_url",
    value: string,
  ) {
    if (!job) return;
    setBusy("links");
    setActionError(null);
    try {
      const attachments = {
        items: Array.isArray(job.attachments) ? job.attachments : [],
        google_form_url:
          key === "google_form_url" ? value || null : job.google_form_url ?? null,
        responses_url:
          key === "responses_url" ? value || null : job.responses_url ?? null,
      };
      await api(`/ats/employer/jobs/${job.id}`, {
        method: "PUT",
        body: { attachments },
      });
      await reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't save the link");
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!job) return;
    setActionError(null);
    if (!title.trim()) {
      setActionError("Title is required.");
      return;
    }
    setBusy("save");
    try {
      const toInt = (s: string): number | null =>
        s.trim() === ""
          ? null
          : Number.isFinite(parseInt(s, 10))
            ? parseInt(s, 10)
            : null;
      const payload = {
        title: title.trim(),
        description,
        requirements,
        benefits,
        role_type: roleType || null,
        hiring_type: hiringType || null,
        location_text: locationText,
        city_id: cityId ? parseInt(cityId, 10) : null,
        department_id: departmentId ? parseInt(departmentId, 10) : null,
        salary_min: toInt(salaryMin),
        salary_max: toInt(salaryMax),
        salary_period: salaryPeriod,
        experience_min: toInt(experienceMin),
        experience_max: toInt(experienceMax),
        experience_text: experienceText,
        openings: toInt(openings),
        application_deadline: deadline || null,
      };
      await api(`/ats/employer/jobs/${job.id}`, { method: "PUT", body: payload });
      setEditing(false);
      await reload();
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setActionError(err?.body?.error || err?.message || "Could not save");
    } finally {
      setBusy(null);
    }
  }

  async function transition(action: "publish" | "close") {
    if (!job) return;
    setActionError(null);
    setBusy(action);
    try {
      await api(`/ats/employer/jobs/${job.id}/${action}`, { method: "POST" });
      await reload();
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setActionError(err?.body?.error || err?.message || `Could not ${action}`);
    } finally {
      setBusy(null);
    }
  }

  async function del() {
    if (!job) return;
    // Job delete cascades to all applications + their interviews (FK
    // on_delete). Warn honestly with the count instead of the old (false)
    // "the backend may refuse". Per ATS CRUD audit 2026-06-25.
    const n =
      typeof job.applicants_count === "number" ? job.applicants_count : 0;
    const warn =
      n > 0
        ? `Delete "${job.title}"? This permanently deletes the job AND its ${n} application${n === 1 ? "" : "s"} (plus any scheduled interviews). This cannot be undone.`
        : `Delete "${job.title}"? This permanently deletes the job. This cannot be undone.`;
    if (!window.confirm(warn)) {
      return;
    }
    setActionError(null);
    setBusy("delete");
    try {
      await api(`/ats/employer/jobs/${job.id}`, { method: "DELETE" });
      router.push("/ats/employer/jobs");
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setActionError(err?.body?.error || err?.message || "Could not delete");
      setBusy(null);
    }
  }

  async function copyLink() {
    const url = publicUrl(job?.slug);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback: ignore
    }
  }

  if (loading && !job) {
    return <div className="text-sm text-slate-500">Loading…</div>;
  }
  if (error || !job) {
    return (
      <div className="space-y-4">
        <Link
          href="/ats/employer/jobs"
          className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ← All jobs
        </Link>
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error || "Not found"}
        </div>
      </div>
    );
  }

  const url = publicUrl(job.slug);

  return (
    <div className="space-y-5">
      <Link
        href="/ats/employer/jobs"
        className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
      >
        ← All jobs
      </Link>

      {/* Header banner */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                {job.title}
              </h1>
              <span
                className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${
                  STATUS_BADGE[job.status] || "bg-slate-100 text-slate-700"
                }`}
              >
                {job.status}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-500">
              {job.department?.name && <span>{job.department.name}</span>}
              {job.city?.name && <span> · {job.city.name}</span>}
              {job.role_type && (
                <span className="capitalize"> · {job.role_type.replace(/_/g, " ")}</span>
              )}
              {job.openings ? <span> · {job.openings} openings</span> : null}
            </p>
            {job.published_at && (
              <p className="mt-1 text-xs text-slate-500">
                Published {formatDateTimeLong(job.published_at)}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {!editing && (
              <button
                onClick={() => setEditing(true)}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Edit
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Action bar */}
      {!editing && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 flex items-center gap-2 flex-wrap">
          {job.status === "draft" && (
            <button
              onClick={() => transition("publish")}
              disabled={busy !== null}
              className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 text-sm font-bold disabled:opacity-50"
            >
              {busy === "publish" ? "Publishing…" : "Publish"}
            </button>
          )}
          {job.status === "published" && (
            <button
              onClick={() => transition("close")}
              disabled={busy !== null}
              className="rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-3 py-1.5 text-sm font-bold disabled:opacity-50"
            >
              {busy === "close" ? "Closing…" : "Close"}
            </button>
          )}
          {job.status === "closed" && (
            <button
              onClick={() => transition("publish")}
              disabled={busy !== null}
              className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 text-sm font-bold disabled:opacity-50"
            >
              {busy === "publish" ? "Re-publishing…" : "Re-publish"}
            </button>
          )}
          {url && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              View public link ↗
            </a>
          )}
          {url && (
            <button
              onClick={copyLink}
              className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              {copied ? "Copied ✓" : "Copy public link"}
            </button>
          )}
          <JobLinkButton
            label="Google Form"
            url={job.google_form_url}
            busy={busy === "links"}
            onSet={(u) => saveLinks("google_form_url", u)}
          />
          <JobLinkButton
            label="Responses"
            url={job.responses_url}
            busy={busy === "links"}
            onSet={(u) => saveLinks("responses_url", u)}
          />
          <div className="flex-1" />
          <button
            onClick={del}
            disabled={busy !== null}
            className="rounded-lg border border-rose-300 dark:border-rose-700 px-3 py-1.5 text-sm font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-900/20 disabled:opacity-50"
          >
            {busy === "delete" ? "Deleting…" : "Delete"}
          </button>
        </div>
      )}

      {actionError && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {actionError}
        </div>
      )}

      {/* Body — read-only or edit */}
      {!editing ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 space-y-5">
            {job.description && (
              <Section title="Description">
                <HtmlBlock html={job.description} />
              </Section>
            )}
            {job.requirements && (
              <Section title="Requirements">
                <HtmlBlock html={job.requirements} />
              </Section>
            )}
            {job.benefits && (
              <Section title="Benefits">
                <HtmlBlock html={job.benefits} />
              </Section>
            )}
            {!job.description && !job.requirements && !job.benefits && (
              <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-6 text-sm text-slate-500 text-center">
                No description yet. Click <strong>Edit</strong> to add one.
              </div>
            )}
          </div>
          <aside className="space-y-3">
            <Section title="Facts">
              <div className="space-y-2 text-sm">
                <Fact label="Role type" value={job.role_type?.replace(/_/g, " ")} />
                <Fact label="Hiring type" value={job.hiring_type?.replace(/_/g, " ")} />
                <Fact label="Location" value={job.location_text || job.city?.name} />
                <Fact label="Department" value={job.department?.name} />
                <Fact label="Openings" value={job.openings?.toString()} />
                <Fact
                  label="Salary"
                  value={fmtSalary(job.salary_min, job.salary_max, job.salary_period)}
                />
                <Fact
                  label="Experience"
                  value={
                    job.experience_text ||
                    fmtExperience(job.experience_min, job.experience_max)
                  }
                />
                <Fact
                  label="Deadline"
                  value={
                    job.application_deadline
                      ? formatDateLong(job.application_deadline)
                      : null
                  }
                />
              </div>
            </Section>
          </aside>
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4">
          <Field label="Title *" value={title} onChange={setTitle} />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldSelect
              label="Role type"
              value={roleType}
              onChange={setRoleType}
              options={ROLE_TYPES}
            />
            <FieldSelect
              label="Hiring type"
              value={hiringType}
              onChange={setHiringType}
              options={ROLE_TYPES}
            />
          </div>

          <FieldTextarea
            label="Description"
            value={description}
            onChange={setDescription}
            rows={6}
          />
          <FieldTextarea
            label="Requirements"
            value={requirements}
            onChange={setRequirements}
            rows={4}
          />
          <FieldTextarea
            label="Benefits"
            value={benefits}
            onChange={setBenefits}
            rows={4}
          />

          <Field
            label="Location text"
            value={locationText}
            onChange={setLocationText}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldSelect
              label="City"
              value={cityId}
              onChange={setCityId}
              options={[
                { value: "", label: "—" },
                ...cities.map((c) => ({ value: String(c.id), label: c.name })),
              ]}
            />
            <FieldSelect
              label="Department"
              value={departmentId}
              onChange={setDepartmentId}
              options={[
                { value: "", label: "—" },
                ...departments.map((d) => ({
                  value: String(d.id),
                  label: d.name,
                })),
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field
              label="Salary min"
              value={salaryMin}
              onChange={setSalaryMin}
              type="number"
            />
            <Field
              label="Salary max"
              value={salaryMax}
              onChange={setSalaryMax}
              type="number"
            />
            <FieldSelect
              label="Period"
              value={salaryPeriod}
              onChange={setSalaryPeriod}
              options={SALARY_PERIODS}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field
              label="Experience min (yrs)"
              value={experienceMin}
              onChange={setExperienceMin}
              type="number"
            />
            <Field
              label="Experience max (yrs)"
              value={experienceMax}
              onChange={setExperienceMax}
              type="number"
            />
            <Field
              label="Experience text"
              value={experienceText}
              onChange={setExperienceText}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field
              label="Openings"
              value={openings}
              onChange={setOpenings}
              type="number"
            />
            <FieldDate
              label="Application deadline"
              value={deadline}
              onChange={setDeadline}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
            <button
              onClick={() => {
                setEditing(false);
                hydrateEditFields(job);
              }}
              disabled={busy !== null}
              className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              onClick={save}
              disabled={busy !== null}
              className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-bold shadow-sm disabled:opacity-50"
            >
              {busy === "save" ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      )}

      {/* Applicants summary */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 flex items-center justify-between flex-wrap gap-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Applicants for this job
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
            {typeof job.applicants_count === "number" ? job.applicants_count : "—"}
          </div>
        </div>
        <Link
          href={`/ats/employer/applicants?job_id=${job.id}`}
          className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm transition"
        >
          View applicants →
        </Link>
      </div>
    </div>
  );
}

function fmtSalary(
  min?: number | null,
  max?: number | null,
  period?: string | null
): string | null {
  if (!min && !max) return null;
  const suf = period === "year" ? " / yr" : period === "month" ? " / mo" : "";
  const f = (n: number) =>
    n >= 100000
      ? `${(n / 100000).toFixed(n % 100000 ? 1 : 0)}L`
      : `${(n / 1000).toFixed(0)}k`;
  if (min && max) return `₹${f(min)}–${f(max)}${suf}`;
  if (min) return `₹${f(min)}+${suf}`;
  return `up to ₹${f(max!)}${suf}`;
}

function fmtExperience(min?: number | null, max?: number | null): string | null {
  if (min == null && max == null) return null;
  if (min != null && max != null) return `${min}–${max} yrs`;
  if (min != null) return `${min}+ yrs`;
  return `up to ${max} yrs`;
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
        {title}
      </h2>
      {children}
    </section>
  );
}

function HtmlBlock({ html }: { html: string }) {
  return (
    <div
      className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 [&_ul]:list-disc [&_ul]:ml-5 [&_ol]:list-decimal [&_ol]:ml-5 [&_p]:mb-3 [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-2 [&_strong]:font-semibold"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function Fact({
  label,
  value,
}: {
  label: string;
  value?: string | null;
}) {
  if (!value) return null;
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </div>
      <div className="mt-0.5 text-sm text-slate-800 dark:text-slate-200 capitalize">
        {value}
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      />
    </label>
  );
}

function FieldTextarea({
  label,
  value,
  onChange,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none font-mono"
      />
    </label>
  );
}

function FieldDate({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <input
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      />
    </label>
  );
}

function FieldSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
