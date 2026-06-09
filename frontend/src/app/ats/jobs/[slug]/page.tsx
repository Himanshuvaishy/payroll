"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatDateLong } from "@/lib/dates";

type Job = {
  id: string;
  title: string;
  slug: string;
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
  company?: { id: number; name: string; logo_url?: string | null } | null;
  city?: { id: number; name: string } | null;
  department?: { id: number; name: string } | null;
};

function formatSalary(j: Job): string | null {
  if (!j.salary_min && !j.salary_max) return null;
  const fmt = (n: number) =>
    n >= 100000 ? `${(n / 100000).toFixed(n % 100000 ? 1 : 0)}L` : `${(n / 1000).toFixed(0)}k`;
  const period = j.salary_period === "year" ? " / year" : j.salary_period === "month" ? " / month" : "";
  if (j.salary_min && j.salary_max) return `₹${fmt(j.salary_min)} – ₹${fmt(j.salary_max)}${period}`;
  if (j.salary_min) return `₹${fmt(j.salary_min)}+${period}`;
  return `up to ₹${fmt(j.salary_max!)}${period}`;
}

function formatExperience(j: Job): string | null {
  if (j.experience_text) return j.experience_text;
  if (j.experience_min != null && j.experience_max != null) {
    return `${j.experience_min}–${j.experience_max} years`;
  }
  if (j.experience_min != null) return `${j.experience_min}+ years`;
  if (j.experience_max != null) return `up to ${j.experience_max} years`;
  return null;
}

export default function PublicJobDetailPage() {
  const params = useParams<{ slug: string }>();
  const [job, setJob] = useState<Job | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params?.slug) return;
    setLoading(true);
    setError(null);
    api<{ data: Job }>(`/ats/jobs/${params.slug}`, { auth: false })
      .then((r) => setJob(r.data))
      .catch((e: unknown) => {
        const err = e as { body?: { error?: string }; message?: string; status?: number };
        if (err?.status === 404) setError("This job is no longer accepting applications.");
        else setError(err?.body?.error || err?.message || "Could not load this job");
      })
      .finally(() => setLoading(false));
  }, [params?.slug]);

  if (loading) return <div className="text-sm text-slate-500">Loading…</div>;
  if (error || !job) {
    return (
      <div className="space-y-4">
        <Link
          href="/ats/jobs"
          className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ← Back to all jobs
        </Link>
        <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error || "Job not found."}
        </div>
      </div>
    );
  }

  const salary = formatSalary(job);
  const experience = formatExperience(job);

  return (
    <div className="space-y-6">
      <Link
        href="/ats/jobs"
        className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
      >
        ← Back to all jobs
      </Link>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main column: title + description */}
        <div className="lg:col-span-2 space-y-5">
          <div>
            <h1 className="text-3xl font-bold text-slate-900 dark:text-slate-100">
              {job.title}
            </h1>
            {job.company?.name && (
              <p className="mt-2 text-base text-slate-600 dark:text-slate-400">
                {job.company.name}
              </p>
            )}
            {(job.location_text || job.city?.name) && (
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-500">
                📍 {job.location_text || job.city?.name}
              </p>
            )}
          </div>

          {/* Description — server-sanitised HTML from the JD parser */}
          {job.description && (
            <Section title="About the role">
              <div
                className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 [&_ul]:list-disc [&_ul]:ml-5 [&_ol]:list-decimal [&_ol]:ml-5 [&_p]:mb-3 [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:text-slate-900 dark:[&_h3]:text-slate-100 [&_strong]:font-semibold [&_a]:text-indigo-600 dark:[&_a]:text-indigo-400 [&_a]:underline"
                dangerouslySetInnerHTML={{ __html: job.description }}
              />
            </Section>
          )}

          {job.requirements && (
            <Section title="Requirements">
              <div
                className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 [&_ul]:list-disc [&_ul]:ml-5 [&_ol]:list-decimal [&_ol]:ml-5 [&_p]:mb-3 [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:text-slate-900 dark:[&_h3]:text-slate-100 [&_strong]:font-semibold"
                dangerouslySetInnerHTML={{ __html: job.requirements }}
              />
            </Section>
          )}

          {job.benefits && (
            <Section title="Benefits">
              <div
                className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 [&_ul]:list-disc [&_ul]:ml-5 [&_ol]:list-decimal [&_ol]:ml-5 [&_p]:mb-3 [&_strong]:font-semibold"
                dangerouslySetInnerHTML={{ __html: job.benefits }}
              />
            </Section>
          )}
        </div>

        {/* Sidebar: facts + apply CTA */}
        <aside className="lg:col-span-1">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 sticky top-20 space-y-4">
            <Link
              href={`/ats/apply/${job.slug}`}
              className="block w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-center px-4 py-3 text-sm font-bold shadow-sm transition"
            >
              Apply for this role →
            </Link>

            <div className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-4">
              {job.role_type && <Fact label="Role type" value={job.role_type.replace(/_/g, " ")} />}
              {(job.location_text || job.city?.name) && (
                <Fact label="Location" value={job.location_text || job.city?.name || "—"} />
              )}
              {salary && <Fact label="Salary" value={salary} />}
              {experience && <Fact label="Experience" value={experience} />}
              {job.openings ? (
                <Fact label="Openings" value={`${job.openings}`} />
              ) : null}
              {job.shift_timing && <Fact label="Shift" value={job.shift_timing} />}
              {job.weekly_off && <Fact label="Weekly off" value={job.weekly_off} />}
              {job.application_deadline && (
                <Fact
                  label="Apply by"
                  value={formatDateLong(job.application_deadline)}
                />
              )}
              {job.department?.name && (
                <Fact label="Department" value={job.department.name} />
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </div>
      <div className="mt-0.5 text-sm text-slate-800 dark:text-slate-200 capitalize">
        {value}
      </div>
    </div>
  );
}
