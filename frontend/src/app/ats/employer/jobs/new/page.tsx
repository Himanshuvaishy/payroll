"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type City = { id: number; name: string; slug?: string; state?: string };
type Department = { id: number; name: string; slug?: string };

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
  department_id?: number | null;
  city_id?: number | null;
};

const ROLE_TYPES = [
  { value: "", label: "—" },
  { value: "full_time", label: "Full-time" },
  { value: "part_time", label: "Part-time" },
  { value: "contract", label: "Contract" },
  { value: "internship", label: "Internship" },
];

const SALARY_PERIODS = [
  { value: "month", label: "Per month" },
  { value: "year", label: "Per year" },
];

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
  const [salaryPeriod, setSalaryPeriod] = useState("month");
  const [experienceMin, setExperienceMin] = useState("");
  const [experienceMax, setExperienceMax] = useState("");
  const [experienceText, setExperienceText] = useState("");
  const [openings, setOpenings] = useState("1");
  const [deadline, setDeadline] = useState("");

  const [cities, setCities] = useState<City[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [submitting, setSubmitting] = useState<"draft" | "publish" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ data: City[] }>("/ats/cities")
      .then((r) => setCities(r.data || []))
      .catch(() => setCities([]));
    api<{ data: Department[] }>("/ats/departments")
      .then((r) => setDepartments(r.data || []))
      .catch(() => setDepartments([]));
  }, []);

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
      department_id: departmentId ? parseInt(departmentId, 10) : null,
      city_id: cityId ? parseInt(cityId, 10) : null,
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
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Could not save job");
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

        <FieldTextarea
          label="Description (HTML allowed)"
          value={description}
          onChange={setDescription}
          rows={6}
          placeholder="What does the role involve?"
        />

        <FieldTextarea
          label="Requirements"
          value={requirements}
          onChange={setRequirements}
          rows={4}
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
              ...departments.map((d) => ({ value: String(d.id), label: d.name })),
            ]}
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
