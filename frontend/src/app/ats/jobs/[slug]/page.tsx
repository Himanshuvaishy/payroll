"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatDateLong } from "@/lib/dates";

type Company = {
  id: number | string;
  name: string;
  logo_url?: string | null;
  type?: string | null;
  website?: string | null;
  city_text?: string | null;
  approval_status?: string | null;
};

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
  company?: Company | null;
  city?: { id: number; name: string } | null;
  department?: { id: number; name: string } | null;
};

function formatSalary(j: Job): string | null {
  if (!j.salary_min && !j.salary_max) return null;
  const fmt = (n: number) =>
    n >= 100000 ? `${(n / 100000).toFixed(n % 100000 ? 1 : 0)}L` : `${(n / 1000).toFixed(0)}k`;
  const period =
    j.salary_period === "year" ? " / year" : j.salary_period === "month" ? " / month" : "";
  if (j.salary_min && j.salary_max) return `₹${fmt(j.salary_min)} – ₹${fmt(j.salary_max)}${period}`;
  if (j.salary_min) return `₹${fmt(j.salary_min)}+${period}`;
  return `up to ₹${fmt(j.salary_max!)}${period}`;
}

function formatExperience(j: Job): string | null {
  if (j.experience_text) return j.experience_text;
  if (j.experience_min != null && j.experience_max != null)
    return `${j.experience_min}–${j.experience_max} years`;
  if (j.experience_min != null) return `${j.experience_min}+ years`;
  if (j.experience_max != null) return `up to ${j.experience_max} years`;
  return null;
}

function relativeTime(iso?: string | null): string | null {
  if (!iso) return null;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "Posted today";
  if (days === 1) return "Posted yesterday";
  if (days < 30) return `Posted ${days} days ago`;
  const months = Math.floor(days / 30);
  return months === 1 ? "Posted a month ago" : `Posted ${months} months ago`;
}

const STEPS = [
  { icon: "📝", title: "Apply", sub: "Share your details in ~2 minutes" },
  { icon: "👀", title: "We review", sub: "Our team screens your profile" },
  { icon: "🍳", title: "Trial / Interview", sub: "Show us what you can do" },
  { icon: "🎉", title: "Offer & onboard", sub: "Join the team" },
];

export default function PublicJobDetailPage() {
  const params = useParams<{ slug: string }>();
  const [job, setJob] = useState<Job | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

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

  function copyLink() {
    navigator.clipboard
      ?.writeText(window.location.href)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-4">
        <div className="h-52 animate-pulse rounded-3xl bg-slate-100 dark:bg-slate-800/60" />
        <div className="mt-6 grid gap-6 lg:grid-cols-3">
          <div className="h-72 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800/60 lg:col-span-2" />
          <div className="h-72 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800/60" />
        </div>
      </div>
    );
  }

  if (error || !job) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-4">
        <Link href="/ats/jobs" className="text-sm text-indigo-500 hover:underline">
          ← Back to all jobs
        </Link>
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
          <div className="text-5xl">🔍</div>
          <p className="mt-4 text-slate-600 dark:text-slate-300">{error || "Job not found."}</p>
          <Link
            href="/ats/jobs"
            className="mt-6 inline-block rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
          >
            Browse open roles
          </Link>
        </div>
      </div>
    );
  }

  const salary = formatSalary(job);
  const experience = formatExperience(job);
  const location = job.location_text || job.city?.name || job.company?.city_text || null;
  const roleType = job.role_type?.replace(/_/g, " ") || job.hiring_type?.replace(/_/g, " ") || null;
  const posted = relativeTime(job.published_at);
  const company = job.company?.name || "";
  const verified = job.company?.approval_status === "approved";
  const applyHref = `/ats/apply/${job.slug}`;

  return (
    <div className="mx-auto max-w-5xl px-4">
      <Link
        href="/ats/jobs"
        className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 transition hover:text-indigo-500"
      >
        ← Back to all jobs
      </Link>

      {/* Hero */}
      <div className="relative overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {/* decorative glow */}
        <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-gradient-to-br from-indigo-400/30 to-purple-500/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-20 -left-10 h-48 w-48 rounded-full bg-gradient-to-br from-sky-400/20 to-indigo-500/20 blur-3xl" />
        <div className="relative p-6 sm:p-8">
          <div className="flex items-start gap-4 sm:gap-5">
            {job.company?.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={job.company.logo_url}
                alt={company}
                className="h-16 w-16 shrink-0 rounded-2xl object-cover shadow-md ring-1 ring-slate-200 dark:ring-slate-700"
              />
            ) : (
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 text-2xl font-bold text-white shadow-lg">
                {(company || "?").charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-4xl">
                {job.title}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className="font-semibold text-slate-700 dark:text-slate-200">{company}</span>
                {verified && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                    ✓ Verified employer
                  </span>
                )}
                {posted && <span className="text-slate-400">· {posted}</span>}
              </div>
            </div>
          </div>

          {/* vibrant fact pills */}
          <div className="mt-5 flex flex-wrap gap-2">
            {location && <Pill icon="📍" tone="blue">{location}</Pill>}
            {roleType && <Pill icon="💼" tone="indigo" className="capitalize">{roleType}</Pill>}
            {salary && <Pill icon="💰" tone="emerald">{salary}</Pill>}
            {experience && <Pill icon="🧭" tone="amber">{experience}</Pill>}
            {job.openings ? (
              <Pill icon="👥" tone="purple">
                {job.openings} opening{job.openings > 1 ? "s" : ""}
              </Pill>
            ) : null}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              href={applyHref}
              className="rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-500/25 transition hover:from-indigo-500 hover:to-purple-500 hover:shadow-indigo-500/40"
            >
              Apply for this role →
            </Link>
            <button
              type="button"
              onClick={copyLink}
              className="rounded-xl border border-slate-300 bg-white/70 px-4 py-3 text-sm font-medium text-slate-700 backdrop-blur transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {copied ? "Link copied ✓" : "🔗 Share"}
            </button>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Section title="About the role">
            {job.description ? (
              <Prose html={job.description} />
            ) : (
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {job.title} position at {company || "our company"}. We&apos;re
                looking for someone keen to learn and grow with the team — apply
                below and we&apos;ll be in touch.
              </p>
            )}
          </Section>

          {job.requirements && (
            <Section title="Requirements">
              <Prose html={job.requirements} />
            </Section>
          )}

          {job.benefits && (
            <Section title="Benefits">
              <Prose html={job.benefits} />
            </Section>
          )}

          {/* Hiring process */}
          <Section title="How hiring works">
            <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {STEPS.map((s, i) => (
                <li
                  key={s.title}
                  className="flex items-start gap-3 rounded-xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/40"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-base shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
                    {s.icon}
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                      <span className="text-indigo-500">{i + 1}.</span> {s.title}
                    </div>
                    <div className="text-xs text-slate-500">{s.sub}</div>
                  </div>
                </li>
              ))}
            </ol>
          </Section>
        </div>

        {/* Sticky overview */}
        <aside className="lg:col-span-1">
          <div className="sticky top-20 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <Link
                href={applyHref}
                className="block w-full rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 px-4 py-3 text-center text-sm font-bold text-white shadow-lg shadow-indigo-500/25 transition hover:from-indigo-500 hover:to-purple-500"
              >
                Apply for this role →
              </Link>
              <div className="mt-4 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                {roleType && <Fact icon="💼" label="Role type" value={roleType} capitalize />}
                {location && <Fact icon="📍" label="Location" value={location} />}
                {salary && <Fact icon="💰" label="Salary" value={salary} />}
                {experience && <Fact icon="🧭" label="Experience" value={experience} />}
                {job.openings ? <Fact icon="👥" label="Openings" value={`${job.openings}`} /> : null}
                {job.shift_timing && <Fact icon="🕒" label="Shift" value={job.shift_timing} />}
                {job.weekly_off && <Fact icon="📅" label="Weekly off" value={job.weekly_off} />}
                {job.department?.name && <Fact icon="🏷️" label="Department" value={job.department.name} />}
                {job.application_deadline && (
                  <Fact icon="⏳" label="Apply by" value={formatDateLong(job.application_deadline)} />
                )}
              </div>
            </div>

            {/* Company snapshot */}
            {company && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  About the company
                </h3>
                <div className="flex items-center gap-3">
                  {job.company?.logo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={job.company.logo_url}
                      alt={company}
                      className="h-10 w-10 rounded-xl object-cover ring-1 ring-slate-200 dark:ring-slate-700"
                    />
                  ) : (
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-sm font-bold text-white">
                      {company.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
                      {company}
                    </div>
                    {job.company?.type && (
                      <div className="text-xs capitalize text-slate-500">{job.company.type}</div>
                    )}
                  </div>
                </div>
                {job.company?.website && (
                  <a
                    href={job.company.website}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 inline-block text-sm text-indigo-500 hover:underline"
                  >
                    Visit website ↗
                  </a>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Closing banner */}
      <div className="relative mt-8 overflow-hidden rounded-3xl bg-gradient-to-r from-indigo-600 via-violet-600 to-purple-600 px-6 py-9 text-center sm:px-10">
        <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/10 blur-2xl" />
        <h2 className="relative text-xl font-extrabold text-white sm:text-2xl">
          Ready to join {company || "the team"}?
        </h2>
        <p className="relative mt-1.5 text-sm text-indigo-100">
          It takes just a couple of minutes to apply.
        </p>
        <Link
          href={applyHref}
          className="relative mt-5 inline-block rounded-xl bg-white px-7 py-3 text-sm font-bold text-indigo-700 shadow-lg transition hover:-translate-y-0.5 hover:bg-indigo-50"
        >
          Apply for this role →
        </Link>
      </div>
    </div>
  );
}

const TONES: Record<string, string> = {
  blue: "bg-blue-50 text-blue-700 ring-blue-100 dark:bg-blue-500/10 dark:text-blue-300 dark:ring-blue-500/20",
  indigo:
    "bg-indigo-50 text-indigo-700 ring-indigo-100 dark:bg-indigo-500/10 dark:text-indigo-300 dark:ring-indigo-500/20",
  emerald:
    "bg-emerald-50 text-emerald-700 ring-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/20",
  amber:
    "bg-amber-50 text-amber-700 ring-amber-100 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/20",
  purple:
    "bg-purple-50 text-purple-700 ring-purple-100 dark:bg-purple-500/10 dark:text-purple-300 dark:ring-purple-500/20",
};

function Pill({
  icon,
  tone,
  children,
  className = "",
}: {
  icon: string;
  tone: keyof typeof TONES | string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ring-1 ${TONES[tone] || TONES.indigo} ${className}`}
    >
      <span>{icon}</span>
      {children}
    </span>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
      <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Prose({ html }: { html: string }) {
  return (
    <div
      className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 [&_a]:text-indigo-500 [&_a]:underline [&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:font-semibold [&_h3]:text-slate-900 dark:[&_h3]:text-slate-100 [&_ol]:ml-5 [&_ol]:list-decimal [&_p]:mb-3 [&_strong]:font-semibold [&_ul]:ml-5 [&_ul]:list-disc"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function Fact({
  icon,
  label,
  value,
  capitalize,
}: {
  icon: string;
  label: string;
  value: string;
  capitalize?: boolean;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="text-base leading-5">{icon}</span>
      <div className="min-w-0">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">{label}</div>
        <div
          className={`mt-0.5 text-sm font-medium text-slate-800 dark:text-slate-100 ${capitalize ? "capitalize" : ""}`}
        >
          {value}
        </div>
      </div>
    </div>
  );
}
