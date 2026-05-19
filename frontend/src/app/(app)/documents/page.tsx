"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatIndianDate } from "@/lib/dates";

type Doc = {
  id: number;
  kind: DocKind;
  title: string;
  url: string;
  mime: string;
  size_bytes: number;
  owner_id: number;
  inserted_at: string;
};

// Document kinds employees can upload. Expanded 2026-05-19 to cover
// the Core Features brief — bank proof, offer letter, salary slip
// (from previous employer), and other ID proofs. Backend's existing
// validate_inclusion on documents.kind already permits these values,
// so this is a pure UI change.
type DocKind =
  | "pan"
  | "aadhaar"
  | "bank"
  | "offer"
  | "salary"
  | "id_proof"
  | "other";

const KIND_LABELS: Record<DocKind, string> = {
  pan: "PAN card",
  aadhaar: "Aadhaar",
  bank: "Bank passbook / Cancelled cheque",
  offer: "Offer letter",
  salary: "Previous salary slip",
  id_proof: "Other ID proof (Voter / DL / Passport)",
  other: "Other",
};

export default function DocumentsPage() {
  const { me } = useAuth();
  const isOwner = me?.role === "owner";

  const [docs, setDocs] = useState<Doc[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [kind, setKind] = useState<DocKind>("pan");
  const fileRef = useRef<HTMLInputElement | null>(null);

  async function load() {
    try {
      const r = await api<{ data: Doc[] }>("/documents");
      setDocs(r.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load");
    }
  }

  useEffect(() => {
    if (!me || isOwner) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  async function upload(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setInfo(null);

    const file = fileRef.current?.files?.[0];
    if (!file) {
      setErr("Pick a file first.");
      return;
    }

    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", kind);
      await api("/documents", { method: "POST", body: fd });
      setInfo(`Uploaded ${file.name}.`);
      if (fileRef.current) fileRef.current.value = "";
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number, title: string) {
    if (!confirm(`Delete "${title}"? This cannot be undone.`)) return;
    try {
      await api(`/documents/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
    }
  }

  if (isOwner) {
    return (
      <div className="space-y-6">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Documents</h1>
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-700">
          Owners aren&apos;t on payroll, so there are no personal documents to upload here. To
          view employee documents, drill into an employee from{" "}
          <a href="/admin/employees" className="text-indigo-700 hover:underline">Employees</a>.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Documents</h1>
        <p className="mt-1 text-sm text-slate-600">
          Upload your PAN card and Aadhaar. PDFs and images
          (jpg/png/webp) up to 5 MB.
        </p>
      </div>

      {/* Upload form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <form onSubmit={upload} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
          <label className="block">
            <span className="text-xs text-slate-600">Type *</span>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as DocKind)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              {(Object.keys(KIND_LABELS) as DocKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-xs text-slate-600">File *</span>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,image/jpeg,image/png,image/webp"
              required
              className="mt-1 block w-full cursor-pointer rounded-lg border border-slate-300 bg-white text-sm text-slate-800 file:mr-3 file:cursor-pointer file:border-0 file:bg-indigo-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-indigo-700 hover:file:bg-indigo-100"
            />
          </label>

          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
          >
            {busy ? "Uploading…" : "Upload"}
          </button>
        </form>

        {info && (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            {info}
          </div>
        )}
        {err && (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {err}
          </div>
        )}
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 text-sm font-semibold tracking-tight">Your documents ({docs.length})</h2>
        {docs.length === 0 ? (
          <p className="text-sm text-slate-600">
            Nothing uploaded yet. Pick a type, choose a file, and tap Upload.
          </p>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-sm min-w-[560px]">
              <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="pb-2">Type</th>
                  <th className="pb-2">File</th>
                  <th className="pb-2 text-right">Size</th>
                  <th className="pb-2">Uploaded</th>
                  <th className="pb-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className="border-b border-slate-200/50">
                    <td className="py-2">
                      <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] uppercase tracking-wider text-indigo-700">
                        {KIND_LABELS[d.kind] ?? d.kind}
                      </span>
                    </td>
                    <td className="py-2 font-semibold text-base max-w-[260px] truncate" title={d.title}>
                      {d.title}
                    </td>
                    <td className="py-2 text-right text-sm text-slate-600">{prettyBytes(d.size_bytes)}</td>
                    <td className="py-2 text-sm text-slate-600">
                      {formatIndianDate(d.inserted_at)}
                    </td>
                    <td className="py-2 text-right whitespace-nowrap">
                      <a
                        href={d.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-indigo-600 hover:text-indigo-700 mr-3"
                      >
                        View
                      </a>
                      <button
                        onClick={() => remove(d.id, d.title)}
                        className="text-xs text-rose-700 hover:text-rose-700"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-[11px] text-slate-500">
        Files are stored privately on the server and served over HTTPS. Only you (and your admin)
        can view your documents.
      </p>
    </div>
  );
}

function prettyBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
