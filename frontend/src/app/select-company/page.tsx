"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, setCompanySlug, type Membership, clearToken } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function SelectCompanyPage() {
  const router = useRouter();
  const { refresh } = useAuth();
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<{ memberships: Membership[] }>("/me")
      .then((r) => {
        setMemberships(r.memberships);
        // If only one company, just send them through.
        if (r.memberships.length === 1) {
          setCompanySlug(r.memberships[0].company.slug);
          router.replace("/dashboard");
          return;
        }
        setLoading(false);
      })
      .catch(() => {
        clearToken();
        router.replace("/login");
      });
  }, [router]);

  async function pick(m: Membership) {
    setCompanySlug(m.company.slug);
    await refresh();
    router.replace("/dashboard");
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-slate-600 dark:text-slate-400">Loading…</div>
    );
  }

  if (err) {
    return (
      <div className="flex min-h-screen items-center justify-center text-rose-700 dark:text-rose-300">{err}</div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900 px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 shadow-xl backdrop-blur">
        <h1 className="text-xl font-semibold tracking-tight">Choose a company</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          You belong to multiple companies. Pick one to continue.
        </p>

        <ul className="mt-6 space-y-2">
          {memberships.map((m) => (
            <li key={m.company.id}>
              <button
                onClick={() => pick(m)}
                className="flex w-full items-center justify-between rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-4 py-3 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <span>
                  <div className="font-medium">{m.company.name}</div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {m.company.slug} · {m.company.currency}
                  </div>
                </span>
                <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {m.role}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <button
          onClick={() => {
            clearToken();
            router.replace("/login");
          }}
          className="mt-6 w-full text-center text-xs text-slate-500 hover:text-rose-700"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}
