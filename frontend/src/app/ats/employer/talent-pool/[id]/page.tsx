"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { getAtsToken } from "@/lib/api";

type Detail = {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  college: string | null;
  resume_url: string | null;
  headline: string | null;
  inserted_at: string;
  last_login_at: string | null;
  applications: Array<{ id: string; status: string; job_id: string }>;
};

type Job = {
  id: string;
  title: string;
  status: string;
};

export default function TalentPoolDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const router = useRouter();

  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  // Open jobs at this employer; dropdown source for "Add to job".
  const [jobs, setJobs] = useState<Job[]>([]);
  const [pickedJob, setPickedJob] = useState<string>("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const apiBase =
    process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
    "/api/ats";

  useEffect(() => {
    if (!id) return;
    async function load() {
      setLoading(true);
      setErr(null);
      try {
        const headers = { authorization: `Bearer ${getAtsToken() || ""}` };
        // Fetch candidate + open jobs in parallel — both are needed
        // before the page is interactive.
        const [r, jr] = await Promise.all([
          fetch(`${apiBase}/employer/talent-pool/${id}`, { headers }),
          fetch(`${apiBase}/employer/jobs?status=published`, { headers }),
        ]);
        if (!r.ok) throw new Error(`Candidate: HTTP ${r.status}`);
        const body = (await r.json()) as { data: Detail };
        setData(body.data);

        if (jr.ok) {
          const jbody = (await jr.json()) as { data: Job[] };
          // Only published jobs — drafts/closed aren't sensible
          // destinations for a pool add.
          const open = (jbody.data || []).filter((j) => j.status === "published");
          setJobs(open);
          if (open.length > 0) setPickedJob(open[0].id);
        }
      } catch (e) {
        setErr((e as Error).message || "Couldn't load candidate");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [id, apiBase]);

  async function addToJob() {
    if (!pickedJob || !id) return;
    setAdding(true);
    setAddError(null);
    try {
      const r = await fetch(`${apiBase}/employer/talent-pool/${id}/add-to-job`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${getAtsToken() || ""}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ job_id: pickedJob }),
      });
      if (!r.ok) {
        let msg = `Couldn't add to job (HTTP ${r.status})`;
        try {
          const body = await r.json();
          msg = (body.message as string) || (body.error as string) || msg;
        } catch {
          // fall through
        }
        setAddError(msg);
        return;
      }
      const body = (await r.json()) as {
        data: { application_id: string; job_id: string; candidate_id: string };
      };
      // Jump straight to the application detail — that's the new
      // canonical home for this candidate now that they're a real
      // applicant.
      router.push(`/ats/employer/applicants/${body.data.application_id}`);
    } catch (e) {
      setAddError((e as Error).message || "Couldn't add to job");
    } finally {
      setAdding(false);
    }
  }

  if (loading) {
    return <div className="text-sm text-slate-500">Loading…</div>;
  }

  if (err || !data) {
    return (
      <div className="space-y-4">
        <Link
          href="/ats/employer/talent-pool"
          className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ← Back to talent pool
        </Link>
        <div className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {err || "Candidate not found"}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <Link
          href="/ats/employer/talent-pool"
          className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ← Back to talent pool
        </Link>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {data.name || "(no name)"}
            </h1>
            {data.headline && (
              <div className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                {data.headline}
              </div>
            )}
            <div className="mt-1 text-xs text-slate-500">
              Imported {new Date(data.inserted_at).toLocaleString("en-IN")}
            </div>
          </div>
          {data.resume_url && (
            <a
              href={data.resume_url}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              📎 Open resume
            </a>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone" value={data.phone} mono />
          <Field label="Email" value={data.email} mono />
          <Field label="Latest education" value={data.college} span2 />
        </div>

        {/* Add-to-job panel — visible only when there's at least one
            published job at this employer. Lets the employer push this
            sourced candidate into a real hiring pipeline in one click.
            After success we jump to the application detail page so the
            employer can immediately review/move the status. */}
        <div className="border-t border-slate-200 dark:border-slate-700 pt-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
            Add to a job
          </div>
          {jobs.length === 0 ? (
            <div className="text-xs text-slate-500">
              No published jobs yet.{" "}
              <Link
                href="/ats/employer/jobs/new"
                className="text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Post a job
              </Link>{" "}
              first, then come back to push this candidate into its pipeline.
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={pickedJob}
                onChange={(e) => setPickedJob(e.target.value)}
                className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              >
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title}
                  </option>
                ))}
              </select>
              <button
                onClick={addToJob}
                disabled={!pickedJob || adding}
                className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
              >
                {adding ? "Adding…" : "➕ Add to job"}
              </button>
            </div>
          )}
          {addError && (
            <div className="mt-2 rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {addError}
            </div>
          )}
          <p className="mt-2 text-[11px] text-slate-500">
            Adding moves the candidate from the talent pool to the job&apos;s
            pipeline. They&apos;ll start with status &quot;applied&quot; and
            appear on the Applicants list + Dashboard counts.
          </p>
        </div>

        {data.applications.length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-700 pt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Existing applications ({data.applications.length})
            </div>
            <ul className="space-y-1 text-sm">
              {data.applications.map((a) => (
                <li key={a.id} className="text-slate-700 dark:text-slate-300">
                  <Link
                    href={`/ats/employer/applicants/${a.id}`}
                    className="text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    {a.id.slice(0, 8)}…
                  </Link>{" "}
                  · {a.status}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  mono,
  span2,
}: {
  label: string;
  value: string | null;
  mono?: boolean;
  span2?: boolean;
}) {
  return (
    <div className={span2 ? "sm:col-span-2" : ""}>
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
      <div
        className={`mt-1 text-sm ${
          value ? "text-slate-900 dark:text-slate-100" : "italic text-slate-400"
        } ${mono ? "font-mono" : ""}`}
      >
        {value || "—"}
      </div>
    </div>
  );
}
