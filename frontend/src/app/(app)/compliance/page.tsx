"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { api } from "@/lib/api";
import { formatIndianDate } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";

type Source = { label: string; url: string };
type Section = {
  id: string;
  title: string;
  summary: string;
  bullets: string[];
  sources: Source[];
};

type Compliance = {
  last_reviewed: string;
  state_focus: string;
  sections: Section[];
};

export default function CompliancePage() {
  const [data, setData] = useState<Compliance | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    void api<{ data: Compliance }>("/compliance")
      .then((r) => {
        setData(r.data);
        setOpen(r.data.sections[0]?.id ?? null);
      })
      .catch(() => setData(null));
  }, []);

  if (!data) {
    return <div className="text-sm text-slate-600 dark:text-slate-400">Loading…</div>;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Compliance & Labour Law"
        subtitle={
          <>
            Plain-English summary of laws relevant to Indian SMBs (focus: {data.state_focus}).
            Hyperlinks point to the official source — verify before acting.
          </>
        }
        right={
          <span className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Last reviewed: {formatIndianDate(data.last_reviewed)}
          </span>
        }
      />

      <div className="space-y-3">
        {data.sections.map((s) => {
          const isOpen = open === s.id;
          return (
            <section
              key={s.id}
              className={`rounded-xl border bg-white dark:bg-slate-900 transition ${
                isOpen ? "border-indigo-300 dark:border-indigo-800" : "border-slate-200 dark:border-slate-800"
              }`}
            >
              <button
                onClick={() => setOpen(isOpen ? null : s.id)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              >
                <span className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">{s.title}</span>
                <span
                  className={`text-slate-400 transition ${isOpen ? "rotate-45" : ""}`}
                  aria-hidden
                >
                  +
                </span>
              </button>

              {isOpen && (
                <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 px-4 py-4 text-[13px]">
                  <p className="text-slate-700 dark:text-slate-300">{s.summary}</p>

                  {s.bullets.length > 0 && (
                    <ul className="space-y-2 text-slate-600 dark:text-slate-400">
                      {s.bullets.map((b, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />
                          {b}
                        </li>
                      ))}
                    </ul>
                  )}

                  {s.sources.length > 0 && (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3">
                      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Official sources
                      </div>
                      <ul className="space-y-1.5">
                        {s.sources.map((src, i) => (
                          <li key={i}>
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                            >
                              <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
                              {src.label}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>

      <p className="text-xs text-slate-500">
        Disclaimer: this page is a quick reference and not a substitute for legal advice.
        Always verify the latest text on the linked government source. Last sweep:{" "}
        {formatIndianDate(data.last_reviewed)}.
      </p>
    </div>
  );
}
