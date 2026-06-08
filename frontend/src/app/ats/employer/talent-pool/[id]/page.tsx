"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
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

export default function TalentPoolDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;

  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    async function load() {
      setLoading(true);
      setErr(null);
      try {
        const base =
          process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
          "/api/ats";
        const r = await fetch(`${base}/employer/talent-pool/${id}`, {
          headers: { authorization: `Bearer ${getAtsToken() || ""}` },
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const body = (await r.json()) as { data: Detail };
        setData(body.data);
      } catch (e) {
        setErr((e as Error).message || "Couldn't load candidate");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [id]);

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

        {data.applications.length > 0 ? (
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
        ) : (
          <div className="border-t border-slate-200 dark:border-slate-700 pt-4">
            <div className="text-xs text-slate-500">
              No applications yet. Open the{" "}
              <Link
                href="/ats/employer/jobs"
                className="text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Jobs
              </Link>{" "}
              page to push this candidate into a hiring pipeline.
            </div>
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
