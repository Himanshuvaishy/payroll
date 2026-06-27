"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { api } from "@/lib/api";
import { parseJdFile, type JdFields } from "@/lib/parse-jd";

type City = { id: string; name: string; slug?: string; state?: string };
type Department = { id: string; name: string; slug?: string };

type JobPayload = {
  title: string;
  description?: string;
  requirements?: string;
  benefits?: string;
  role_type?: string;
  hiring_type?: string;
  location_text?: string;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_period?: string;
  experience_min?: number | null;
  experience_max?: number | null;
  experience_text?: string;
  openings?: number;
  application_deadline?: string | null;
  status?: string;
  department_id?: string | null;
  city_id?: string | null;
};

const ROLE_TYPES = [
  { value: "", label: "—" },
  { value: "full_time", label: "Full-time" },
  { value: "part_time", label: "Part-time" },
  { value: "contract", label: "Contract" },
  { value: "internship", label: "Internship" },
];

// Values must match Thn.Jobs.Job's @salary_periods exactly:
//   ~w(monthly stipend hourly annual)
// Previously this list sent "month" / "year" which the backend
// changeset rejected with `salary_period: is invalid` → the user
// saw a generic "validation" error and couldn't save any job.
// Repro: Om 2026-06-09. Added stipend + hourly so internships and
// freelance roles can pick the right cadence.
const SALARY_PERIODS = [
  { value: "monthly", label: "Per month" },
  { value: "annual", label: "Per year" },
  { value: "stipend", label: "Stipend (intern)" },
  { value: "hourly", label: "Per hour" },
];

// JD parser returns hiring_type in internship|full_time|part_time|freelance;
// the form's role/hiring selects use 'contract' instead of 'freelance'.
function mapHiringType(v?: string | null): string | null {
  switch (v) {
    case "internship":
    case "full_time":
    case "part_time":
      return v;
    case "freelance":
      return "contract";
    default:
      return null;
  }
}

export default function NewJobPage() {
  const router = useRouter();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [requirements, setRequirements] = useState("");
  const [benefits, setBenefits] = useState("");
  const [roleType, setRoleType] = useState("full_time");
  const [hiringType, setHiringType] = useState("full_time");
  const [locationText, setLocationText] = useState("");
  const [cityId, setCityId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [salaryMin, setSalaryMin] = useState("");
  const [salaryMax, setSalaryMax] = useState("");
  const [salaryPeriod, setSalaryPeriod] = useState("monthly");
  const [experienceMin, setExperienceMin] = useState("");
  const [experienceMax, setExperienceMax] = useState("");
  const [experienceText, setExperienceText] = useState("");
  const [openings, setOpenings] = useState("1");
  const [deadline, setDeadline] = useState("");

  const [cities, setCities] = useState<City[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [submitting, setSubmitting] = useState<"draft" | "publish" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ data: City[] }>("/ats/cities")
      .then((r) => setCities(r.data || []))
      .catch(() => setCities([]));
    api<{ data: Department[] }>("/ats/departments")
      .then((r) => setDepartments(r.data || []))
      .catch(() => setDepartments([]));
  }, []);

  const applyParsed = useCallback((f: JdFields) => {
    if (f.title) setTitle(f.title);
    const ht = mapHiringType(f.hiring_type);
    if (ht) {
      setRoleType(ht);
      setHiringType(ht);
    }
    if (f.description) setDescription(f.description);
    if (f.requirements) setRequirements(f.requirements);
    if (f.experience_text) setExperienceText(f.experience_text);
    if (f.salary_min != null) setSalaryMin(String(f.salary_min));
    if (f.salary_max != null) setSalaryMax(String(f.salary_max));
    if (f.openings != null) setOpenings(String(f.openings));
    const loc = f.location_text || f.city_name;
    if (loc) setLocationText(loc);
  }, []);

  // Prefill from a JD uploaded on the jobs list (stashed before navigating).
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("jd_prefill");
      if (raw) {
        sessionStorage.removeItem("jd_prefill");
        applyParsed(JSON.parse(raw) as JdFields);
        setImportMsg({ ok: true, text: "JD imported - review the fields below, then Save." });
      }
    } catch {
      /* ignore */
    }
  }, [applyParsed]);

  async function onJdFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    setImportMsg(null);
    try {
      const fields = await parseJdFile(file);
      applyParsed(fields);
      setImportMsg({ ok: true, text: `Imported "${file.name}" - review the fields below, then Save.` });
    } catch (err) {
      setImportMsg({ ok: false, text: (err as Error).message });
    } finally {
      setImporting(false);
    }
  }

  function buildPayload(): JobPayload {
    const toInt = (s: string): number | null =>
      s.trim() === "" ? null : Number.isFinite(parseInt(s, 10)) ? parseInt(s, 10) : null;
    return {
      title: title.trim(),
      description: description || undefined,
      requirements: requirements || undefined,
      benefits: benefits || undefined,
      role_type: roleType || undefined,
      hiring_type: hiringType || undefined,
      location_text: locationText || undefined,
      salary_min: toInt(salaryMin),
      salary_max: toInt(salaryMax),
      salary_period: salaryPeriod,
      experience_min: toInt(experienceMin),
      experience_max: toInt(experienceMax),
      experience_text: experienceText || undefined,
      openings: toInt(openings) ?? 1,
      application_deadline: deadline || null,
      // Both ids are UUIDs (Thn catalog uses binary_id PKs) — send as
      // strings, not parsed ints. Earlier code parseInt'd them, which
      // silently nuked the value and the new job ended up unscoped.
      department_id: departmentId || null,
      city_id: cityId || null,
      status: "draft",
    };
  }

  async function submit(mode: "draft" | "publish") {
    setError(null);
    if (!title.trim()) {
      setError("Title is required.");
      return;
    }
    setSubmitting(mode);
    try {
      const payload = buildPayload();
      const r = await api<{ data: { id: string } }>("/ats/employer/jobs", {
        method: "POST",
        body: payload,
      });
      const id = r.data.id;
      if (mode === "publish") {
        await api(`/ats/employer/jobs/${id}/publish`, { method: "POST" });
      }
      router.push(`/ats/employer/jobs/${id}`);
    } catch (e: unknown) {
      const err = e as {
        body?: { error?: string; details?: Record<string, string[]> };
        message?: string;
      };
      // Backend changeset failures return `{error: "validation", details:
      // {field: ["message"]}}`. Surface the field-level reasons instead
      // of the bare "validation" word so HR can see exactly what failed
      // (e.g. "role_type: is invalid"). Repro: Om 2026-06-09 — couldn't
      // save a new job and the banner just said "validation".
      const details = err?.body?.details;
      let msg: string | undefined;
      if (details && typeof details === "object") {
        msg = Object.entries(details)
          .map(([field, msgs]) => {
            const arr = Array.isArray(msgs) ? msgs : [String(msgs)];
            return `${field}: ${arr.join(", ")}`;
          })
          .join(" · ");
      }
      setError(msg || err?.body?.error || err?.message || "Could not save job");
      setSubmitting(null);
    }
  }

  return (
    <div className="space-y-5 max-w-3xl">
      <Link
        href="/ats/employer/jobs"
        className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
      >
        ← All jobs
      </Link>

      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          New job
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Fill in the basics, then save as a draft or publish it live.
        </p>
      </div>

      <div className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/20 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-slate-700 dark:text-slate-300">
          <span className="font-semibold">Have a JD file?</span> Upload a PDF or Word doc and the form below auto-fills.
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.docx,.doc,.txt"
          className="hidden"
          onChange={onJdFile}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={importing}
          className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm disabled:opacity-50 transition"
        >
          {importing ? "Reading JD..." : "Import JD"}
        </button>
      </div>

      {importMsg && (
        <div
          className={`rounded-lg border p-3 text-sm ${
            importMsg.ok
              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-200"
              : "border-rose-300 bg-rose-50 text-rose-800 dark:bg-rose-900/20 dark:text-rose-200"
          }`}
        >
          {importMsg.text}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4">
        <Field
          label="Title *"
          value={title}
          onChange={setTitle}
          placeholder="e.g. Commis Chef"
        />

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

        <RichText
          label="Description"
          value={description}
          onChange={setDescription}
          placeholder="What does the role involve?"
        />

        <RichText
          label="Requirements"
          value={requirements}
          onChange={setRequirements}
          placeholder="Skills, experience, must-haves…"
        />

        <FieldTextarea
          label="Benefits"
          value={benefits}
          onChange={setBenefits}
          rows={4}
          placeholder="Perks, meals, transport…"
        />

        <Field
          label="Location text"
          value={locationText}
          onChange={setLocationText}
          placeholder="e.g. HSR Layout, Bengaluru"
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <PickerWithCustom
            label="City"
            value={cityId}
            onChange={setCityId}
            options={cities.map((c) => ({
              value: c.id,
              label: c.state ? `${c.name}, ${c.state}` : c.name,
            }))}
            placeholder="Pick a city"
            createPath="/ats/employer/cities"
            createPayload={(name) => ({ name })}
            onCreated={(created) => {
              // Append the new row + auto-select it so the user
              // doesn't have to re-pick after creating.
              setCities((prev) => [
                ...prev,
                { id: created.id, name: created.name, slug: created.slug },
              ]);
              setCityId(created.id);
            }}
          />
          <PickerWithCustom
            label="Department"
            value={departmentId}
            onChange={setDepartmentId}
            options={departments.map((d) => ({ value: d.id, label: d.name }))}
            placeholder="Pick a department"
            createPath="/ats/employer/departments"
            createPayload={(name) => ({ name })}
            onCreated={(created) => {
              setDepartments((prev) => [
                ...prev,
                { id: created.id, name: created.name, slug: created.slug },
              ]);
              setDepartmentId(created.id);
            }}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field
            label="Salary min"
            value={salaryMin}
            onChange={setSalaryMin}
            type="number"
            placeholder="25000"
          />
          <Field
            label="Salary max"
            value={salaryMax}
            onChange={setSalaryMax}
            type="number"
            placeholder="40000"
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
            placeholder="1"
          />
          <Field
            label="Experience max (yrs)"
            value={experienceMax}
            onChange={setExperienceMax}
            type="number"
            placeholder="3"
          />
          <Field
            label="Experience text"
            value={experienceText}
            onChange={setExperienceText}
            placeholder="e.g. fresher welcome"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field
            label="Openings"
            value={openings}
            onChange={setOpenings}
            type="number"
            placeholder="1"
          />
          <FieldDate
            label="Application deadline"
            value={deadline}
            onChange={setDeadline}
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 flex-wrap">
        <Link
          href="/ats/employer/jobs"
          className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          Cancel
        </Link>
        <button
          onClick={() => submit("draft")}
          disabled={submitting !== null}
          className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
        >
          {submitting === "draft" ? "Saving…" : "Save as draft"}
        </button>
        <button
          onClick={() => submit("publish")}
          disabled={submitting !== null}
          className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-bold shadow-sm disabled:opacity-50"
        >
          {submitting === "publish" ? "Publishing…" : "Save & publish"}
        </button>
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
  placeholder,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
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
        placeholder={placeholder}
        rows={rows}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none font-mono"
      />
    </label>
  );
}

function RichText({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Push an externally-set value (e.g. a JD import) into the DOM, but only
  // when it differs from what's there -- re-setting innerHTML while the user
  // types would jump the caret to the start. During typing value already
  // equals innerHTML (emitted onInput), so this no-ops.
  useEffect(() => {
    const el = ref.current;
    if (el && el.innerHTML !== (value || "")) {
      el.innerHTML = value || "";
    }
  }, [value]);

  function exec(cmd: string) {
    document.execCommand(cmd, false);
    if (ref.current) onChange(ref.current.innerHTML);
    ref.current?.focus();
  }

  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <div className="mt-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus-within:border-indigo-500">
        <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-700 px-2 py-1">
          <button
            type="button"
            title="Bold"
            onMouseDown={(e) => {
              e.preventDefault();
              exec("bold");
            }}
            className="rounded px-2 py-0.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            B
          </button>
          <button
            type="button"
            title="Bullet list"
            onMouseDown={(e) => {
              e.preventDefault();
              exec("insertUnorderedList");
            }}
            className="rounded px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            • List
          </button>
          <button
            type="button"
            title="Clear formatting"
            onMouseDown={(e) => {
              e.preventDefault();
              exec("removeFormat");
            }}
            className="rounded px-2 py-0.5 text-xs font-medium text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            Clear
          </button>
        </div>
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          aria-label={placeholder || label}
          onInput={(e) => onChange(e.currentTarget.innerHTML)}
          className="min-h-[140px] px-3 py-2 text-sm leading-relaxed text-slate-900 dark:text-slate-100 focus:outline-none [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_strong]:font-semibold"
        />
      </div>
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

/**
 * Dropdown with an "Other / Add new…" sentinel option that opens an
 * inline text input + Save button. Submitting POSTs to the given
 * createPath (e.g. /ats/employer/cities) with the typed name; on
 * success the parent's onCreated callback gets the new row so it
 * can splice it into the options array + auto-select it.
 *
 * Used on the job form for City + Department so HR isn't blocked
 * waiting for a platform admin to add a missing entry. Slug-based
 * dedupe on the backend means typing the same name twice returns
 * the same row instead of inserting a duplicate.
 */
function PickerWithCustom({
  label,
  value,
  onChange,
  options,
  placeholder,
  createPath,
  createPayload,
  onCreated,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
  createPath: string;
  createPayload: (name: string) => Record<string, unknown>;
  onCreated: (created: { id: string; name: string; slug?: string }) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const SENTINEL = "__add_new__";

  async function save() {
    const name = newName.trim();
    if (!name) return;
    setSaving(true);
    setErr(null);
    try {
      const r = await api<{ data: { id: string; name: string; slug?: string } }>(
        createPath,
        { method: "POST", body: createPayload(name) }
      );
      onCreated(r.data);
      setNewName("");
      setAdding(false);
    } catch (e) {
      const er = e as { body?: { error?: string }; message?: string };
      setErr(er?.body?.error || er?.message || "Couldn't add");
    } finally {
      setSaving(false);
    }
  }

  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      {adding ? (
        <div className="mt-1 flex flex-col gap-1">
          <div className="flex gap-2">
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void save();
                }
                if (e.key === "Escape") setAdding(false);
              }}
              placeholder={`New ${label.toLowerCase()} name`}
              className="flex-1 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={save}
              disabled={!newName.trim() || saving}
              className="rounded-lg bg-indigo-500 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
            >
              {saving ? "Saving…" : "Add"}
            </button>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setNewName("");
                setErr(null);
              }}
              className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
          </div>
          {err && <div className="text-[11px] text-rose-600">{err}</div>}
        </div>
      ) : (
        <select
          value={value}
          onChange={(e) => {
            if (e.target.value === SENTINEL) {
              setAdding(true);
              return;
            }
            onChange(e.target.value);
          }}
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
        >
          <option value="">{placeholder || "—"}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          <option value={SENTINEL}>➕ Add new {label.toLowerCase()}…</option>
        </select>
      )}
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
