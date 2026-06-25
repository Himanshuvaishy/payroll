"use client";

import { useCallback, useEffect, useState } from "react";
import { getAtsToken } from "@/lib/api";

/**
 * Employer → Company profile. Mirrors THN India's /employer/company.
 * Read view (label/value rows + approval badge) with an Edit modal.
 * Backend: ThnWeb.Employer.CompanyController (/api/ats/employer/company).
 * Edit is gated on the edit_profile permission (owner/admin) server-side;
 * the button is hidden for viewers.
 */

type Company = {
  id: string;
  name: string;
  type: string | null;
  city_text: string | null;
  state: string | null;
  address: string | null;
  description: string | null;
  website: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  linkedin_url: string | null;
  instagram_url: string | null;
  google_maps_url: string | null;
  approval_status: string | null;
  status: string | null;
};

type FormState = {
  name: string;
  type: string;
  city_text: string;
  contact_email: string;
  contact_phone: string;
  website: string;
  linkedin_url: string;
  instagram_url: string;
  google_maps_url: string;
  description: string;
};

function atsBase() {
  return (
    process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
    "/api/ats"
  );
}

async function atsFetch(path: string, init?: RequestInit) {
  const res = await fetch(`${atsBase()}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${getAtsToken() || ""}`,
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) {
    const msg =
      (body as { message?: string; error?: string })?.message ||
      (body as { error?: string })?.error ||
      `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return body;
}

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none";

export default function CompanyPage() {
  const [company, setCompany] = useState<Company | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const body = (await atsFetch("/employer/company")) as {
        company: Company;
        permissions: string[];
      };
      setCompany(body.company);
      setCanEdit((body.permissions || []).includes("edit_profile"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load company");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openEdit() {
    if (!company) return;
    setFormErr(null);
    setForm({
      name: company.name || "",
      type: company.type || "",
      city_text: company.city_text || "",
      contact_email: company.contact_email || "",
      contact_phone: company.contact_phone || "",
      website: company.website || "",
      linkedin_url: company.linkedin_url || "",
      instagram_url: company.instagram_url || "",
      google_maps_url: company.google_maps_url || "",
      description: company.description || "",
    });
  }

  async function save() {
    if (!form) return;
    if (!form.name.trim()) {
      setFormErr("Company name is required.");
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      await atsFetch("/employer/company", {
        method: "PUT",
        body: JSON.stringify(form),
      });
      setForm(null);
      await load();
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Company profile
        </h1>
        {canEdit && company && (
          <button
            type="button"
            onClick={openEdit}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Edit
          </button>
        )}
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-slate-500">Loading…</div>
      ) : err ? (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 text-sm text-rose-700 dark:text-rose-300">
          {err}
        </div>
      ) : company ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <Row label="Name" value={company.name} />
          <Row label="Type" value={company.type} />
          <Row
            label="Location"
            value={[company.city_text, company.state].filter(Boolean).join(", ") || company.address}
          />
          <Row label="Email" value={company.contact_email} href={company.contact_email ? `mailto:${company.contact_email}` : undefined} />
          <Row label="Phone" value={company.contact_phone} href={company.contact_phone ? `tel:${company.contact_phone}` : undefined} />
          <Row label="Website" value={company.website} href={company.website || undefined} external />
          <Row label="LinkedIn" value={company.linkedin_url} href={company.linkedin_url || undefined} external />
          <Row label="Instagram" value={company.instagram_url} href={company.instagram_url || undefined} external />
          <Row label="Google Maps" value={company.google_maps_url} href={company.google_maps_url || undefined} external />
          <Row label="Description" value={company.description} />
          <div className="flex items-start gap-4 px-5 py-3.5">
            <span className="w-28 shrink-0 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Approval
            </span>
            <ApprovalBadge status={company.approval_status || company.status} />
          </div>
        </div>
      ) : null}

      {form && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8"
          onClick={() => !saving && setForm(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="mb-4 text-base font-semibold text-slate-900 dark:text-slate-100">
              Edit company profile
            </h2>
            <div className="space-y-3">
              <Field label="Name *">
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} autoFocus />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Type">
                  <input value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className={inputCls} placeholder="hotel / restaurant" />
                </Field>
                <Field label="Location">
                  <input value={form.city_text} onChange={(e) => setForm({ ...form, city_text: e.target.value })} className={inputCls} />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Email">
                  <input value={form.contact_email} onChange={(e) => setForm({ ...form, contact_email: e.target.value })} className={inputCls} />
                </Field>
                <Field label="Phone">
                  <input value={form.contact_phone} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} className={inputCls} />
                </Field>
              </div>
              <Field label="Website">
                <input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} className={inputCls} placeholder="https://…" />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="LinkedIn">
                  <input value={form.linkedin_url} onChange={(e) => setForm({ ...form, linkedin_url: e.target.value })} className={inputCls} />
                </Field>
                <Field label="Instagram">
                  <input value={form.instagram_url} onChange={(e) => setForm({ ...form, instagram_url: e.target.value })} className={inputCls} />
                </Field>
              </div>
              <Field label="Google Maps">
                <input value={form.google_maps_url} onChange={(e) => setForm({ ...form, google_maps_url: e.target.value })} className={inputCls} />
              </Field>
              <Field label="Description">
                <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} className={inputCls} />
              </Field>
            </div>
            {formErr && (
              <div className="mt-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
                {formErr}
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={saving} onClick={() => setForm(null)} className="rounded-lg px-3.5 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50">
                Cancel
              </button>
              <button type="button" disabled={saving} onClick={save} className="rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">
                {saving ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Row({
  label,
  value,
  href,
  external,
}: {
  label: string;
  value: string | null | undefined;
  href?: string;
  external?: boolean;
}) {
  return (
    <div className="flex items-start gap-4 border-b border-slate-100 dark:border-slate-800/60 px-5 py-3.5 last:border-0">
      <span className="w-28 shrink-0 text-xs font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </span>
      {value ? (
        href ? (
          <a
            href={href}
            target={external ? "_blank" : undefined}
            rel={external ? "noreferrer" : undefined}
            className="break-all text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            {value}
          </a>
        ) : (
          <span className="text-sm text-slate-700 dark:text-slate-200">{value}</span>
        )
      ) : (
        <span className="text-sm text-slate-400">—</span>
      )}
    </div>
  );
}

function ApprovalBadge({ status }: { status: string | null | undefined }) {
  const s = (status || "pending").toLowerCase();
  const cls =
    s === "approved" || s === "active"
      ? "bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
      : s === "rejected" || s === "suspended"
        ? "bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300"
        : "bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300";
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>{s}</span>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">{label}</span>
      {children}
    </label>
  );
}
