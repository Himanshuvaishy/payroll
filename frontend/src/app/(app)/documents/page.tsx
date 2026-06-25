"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useDialog } from "@/components/ui/dialog";
import { formatIndianDate } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";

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
// Note: id_proof + tech_cert are kept on the type union for back-
// compat with existing rows that already hold these kinds; the upload
// dropdown no longer surfaces them per the 2026-06-03 picklist trim
// (admins felt PAN + Aadhaar already cover ID, and Technical
// Certification overlaps with Degree / Diploma).
type DocKind =
  | "pan"
  | "aadhaar"
  | "bank"
  | "offer"
  | "salary"
  | "id_proof"
  | "resume"
  | "tenth"
  | "twelfth"
  | "degree"
  | "tech_cert"
  | "internship"
  | "ojt"
  | "experience"
  | "other";

// Listed in upload order — Identity → Bank → Education → Work → Other.
// Matches the verification-documents HR template layout so employees see
// the types in the same sequence the template asked for them. Trimmed
// 2026-06-03: id_proof + tech_cert removed from the picklist; offer +
// experience labels expanded for clarity.
const KIND_LABELS: Record<DocKind, string> = {
  pan: "PAN card",
  aadhaar: "Aadhaar",
  bank: "Bank passbook / Cancelled cheque",
  resume: "Resume / CV",
  tenth: "10th Certificate",
  twelfth: "12th Certificate",
  degree: "Degree / Diploma Certificate",
  internship: "Internship Certificate",
  ojt: "OJT (On-the-Job Training) Certificate",
  offer: "Offer Letter / Joining Letter from Previous Employer",
  salary: "Previous salary slip",
  experience: "Experience Letter(s)",
  other: "Other",
  // Legacy kinds — kept as type members but hidden from the picklist.
  id_proof: "Other ID proof (Voter / DL / Passport)",
  tech_cert: "Technical Certification",
};

// Ordered list of kinds that ACTUALLY appear in the upload dropdown.
// Drives the picklist render AND the auto-advance after upload — once
// the employee submits one type, the next entry in this list that
// they haven't uploaded yet is auto-selected. Legacy id_proof and
// tech_cert are intentionally absent.
const SELECTABLE_KINDS: DocKind[] = [
  "pan",
  "aadhaar",
  "bank",
  "resume",
  "tenth",
  "twelfth",
  "degree",
  "internship",
  "ojt",
  "offer",
  "salary",
  "experience",
  "other",
];

export default function DocumentsPage() {
  const { me } = useAuth();
  const { confirm, alert } = useDialog();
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

  // Pick the next document type the user hasn't uploaded yet, walking
  // through SELECTABLE_KINDS in order. If they've uploaded everything,
  // returns "other" as a sensible default. Skips "other" when picking
  // the next slot since that's a catch-all, not a checklist item.
  function nextKindAfterUpload(uploaded: Doc[], justUploadedKind: DocKind): DocKind {
    const haveByKind = new Set<string>(uploaded.map((d) => d.kind));
    haveByKind.add(justUploadedKind);
    const startIdx = SELECTABLE_KINDS.indexOf(justUploadedKind);
    // Walk forward from the kind we just uploaded; wrap to the start
    // if necessary so even an out-of-order uploader (e.g. did Resume
    // first) sees the next missing checklist item.
    for (let step = 1; step <= SELECTABLE_KINDS.length; step++) {
      const idx = (startIdx + step) % SELECTABLE_KINDS.length;
      const candidate = SELECTABLE_KINDS[idx];
      if (candidate === "other") continue;
      if (!haveByKind.has(candidate)) return candidate;
    }
    return "other";
  }

  async function upload(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setInfo(null);

    const file = fileRef.current?.files?.[0];
    if (!file) {
      setErr("Pick a file first.");
      return;
    }

    const uploadedKind = kind;

    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", uploadedKind);
      await api("/documents", { method: "POST", body: fd });
      if (fileRef.current) fileRef.current.value = "";

      // Load FIRST so nextKindAfterUpload sees the freshly-uploaded
      // row when it walks the canonical order, and so the "Your
      // documents" table reflects the new entry immediately.
      const r = await api<{ data: Doc[] }>("/documents");
      setDocs(r.data);

      const nextKind = nextKindAfterUpload(r.data, uploadedKind);
      const stillMissing = SELECTABLE_KINDS.filter(
        (k) => k !== "other" && !r.data.some((d) => d.kind === k),
      );

      if (stillMissing.length === 0) {
        setInfo(`Uploaded ${KIND_LABELS[uploadedKind]}. All documents on file — thanks!`);
        setKind("other");
      } else {
        setKind(nextKind);
        setInfo(
          `Uploaded ${KIND_LABELS[uploadedKind]}. Next: ${KIND_LABELS[nextKind]}.`,
        );
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number, title: string) {
    if (
      !(await confirm({
        title: `Delete "${title}"?`,
        body: "This cannot be undone.",
        tone: "danger",
      }))
    )
      return;
    try {
      await api(`/documents/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Delete failed");
    }
  }

  if (isOwner) {
    return (
      <div className="space-y-5">
        <PageHeader title="Documents" />
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-4 text-[13px] text-amber-700 dark:text-amber-300">
          Owners aren&apos;t on payroll, so there are no personal documents to upload here. To
          view employee documents, drill into an employee from{" "}
          <a href="/admin/employees" className="text-indigo-600 dark:text-indigo-400 hover:underline">Employees</a>.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Documents"
        subtitle="Upload your PAN card and Aadhaar. PDFs and images (jpg/png/webp) up to 5 MB."
      />

      {/* Upload form */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <form onSubmit={upload} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
          <label className="block">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Type *</span>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as DocKind)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              {SELECTABLE_KINDS.map((k) => {
                const done = docs.some((d) => d.kind === k);
                return (
                  <option key={k} value={k}>
                    {done ? "Done — " : ""}{KIND_LABELS[k]}
                  </option>
                );
              })}
            </select>
          </label>

          <label className="block">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">File *</span>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,image/jpeg,image/png,image/webp"
              required
              className="mt-1 block w-full cursor-pointer rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[13px] text-slate-800 dark:text-slate-200 file:mr-3 file:cursor-pointer file:border-0 file:bg-slate-100 dark:file:bg-slate-800 file:px-3 file:py-2 file:text-[13px] file:font-medium file:text-slate-700 dark:file:text-slate-200 hover:file:bg-slate-200 dark:hover:file:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            />
          </label>

          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {busy ? "Uploading…" : "Upload"}
          </button>
        </form>

        {info && (
          <div className="mt-3 flex items-start gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            <span>{info}</span>
          </div>
        )}
        {err && (
          <div className="mt-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {err}
          </div>
        )}
      </section>

      {/* List */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Your documents ({docs.length})</h2>
        {docs.length === 0 ? (
          <p className="text-[13px] text-slate-500 dark:text-slate-400">
            Nothing uploaded yet. Pick a type, choose a file, and tap Upload.
          </p>
        ) : (
          <>
          {/* MOBILE — card list. Each doc gets a chip + filename + a
              View / Delete row of buttons. */}
          <ul className="space-y-2 sm:hidden">
            {docs.map((d) => (
              <li
                key={`m-doc-${d.id}`}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      {KIND_LABELS[d.kind] ?? d.kind}
                    </span>
                    <div className="mt-1 text-[13px] font-semibold text-slate-900 dark:text-slate-100 break-all" title={d.title}>
                      {d.title}
                    </div>
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                  <span>{prettyBytes(d.size_bytes)}</span>
                  <span>Uploaded {formatIndianDate(d.inserted_at)}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-100 dark:border-slate-800/60 pt-2">
                  <a
                    href={d.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    View
                  </a>
                  <button
                    onClick={() => remove(d.id, d.title)}
                    className="rounded-lg border border-rose-200 dark:border-rose-900 px-3 py-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {/* DESKTOP — table once we have horizontal room. */}
          <div className="hidden sm:block overflow-x-auto -mx-4 px-4">
            <table className="w-full min-w-[560px] text-[13px]">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">File</th>
                  <th className="px-3 py-2 text-right">Size</th>
                  <th className="px-3 py-2">Uploaded</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2">
                      <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        {KIND_LABELS[d.kind] ?? d.kind}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-medium max-w-[260px] truncate text-slate-800 dark:text-slate-200" title={d.title}>
                      {d.title}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-500 dark:text-slate-400">{prettyBytes(d.size_bytes)}</td>
                    <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                      {formatIndianDate(d.inserted_at)}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <a
                        href={d.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline mr-3"
                      >
                        View
                      </a>
                      <button
                        onClick={() => remove(d.id, d.title)}
                        className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      <p className="text-xs text-slate-500">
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
