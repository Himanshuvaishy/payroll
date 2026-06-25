"use client";

import { useState, type ChangeEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Upload, ClipboardList } from "lucide-react";
import * as XLSX from "xlsx";
import { api } from "@/lib/api";
import { PageHeader } from "@/components/page-header";

type Row = {
  phone: string;
  name: string;
  email?: string;
  role?: "employee" | "manager" | "hr" | "admin";
  shift?: "morning" | "evening";
  employee_code?: string;
  date_of_joining?: string;
};

type RowResult = {
  ok: boolean;
  status: "created" | "skipped" | "failed";
  reason?: string;
  invite_id?: number;
  row: Row;
};

function normalizeIndianPhone(raw: string): string {
  const v = (raw || "").trim().replace(/[\s\-()]/g, "");
  if (!v) return v;
  if (v.startsWith("+")) return v;
  if (/^[6-9]\d{9}$/.test(v)) return "+91" + v;
  if (/^91[6-9]\d{9}$/.test(v)) return "+" + v;
  if (/^0[6-9]\d{9}$/.test(v)) return "+91" + v.slice(1);
  return v;
}

function pick(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const lower = k.toLowerCase();
    for (const objKey of Object.keys(obj)) {
      if (objKey.toLowerCase().trim() === lower) {
        const v = obj[objKey];
        if (v == null) return "";
        return String(v).trim();
      }
    }
  }
  return "";
}

function normalizeShift(raw: string): "morning" | "evening" | undefined {
  const v = raw.toLowerCase();
  if (v.includes("morn") || v.startsWith("am") || v.startsWith("a.m")) return "morning";
  if (v.includes("even") || v.includes("night") || v.startsWith("pm")) return "evening";
  return undefined;
}

function normalizeRole(raw: string): Row["role"] | undefined {
  const v = raw.toLowerCase().trim();
  if (["admin", "owner"].includes(v)) return "admin";
  if (["hr"].includes(v)) return "hr";
  if (["manager", "shift head", "head"].includes(v)) return "manager";
  if (["employee", "staff", "worker", ""].includes(v)) return "employee";
  return undefined;
}

function normalizeDate(raw: string): string | undefined {
  if (!raw) return undefined;
  // Excel may give us a serial number or a string
  const num = Number(raw);
  if (!isNaN(num) && num > 30000) {
    // Excel serial date (days since 1899-12-30)
    const d = new Date(Math.round((num - 25569) * 86400 * 1000));
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  // Try ISO first
  const iso = new Date(raw);
  if (!isNaN(iso.getTime())) return iso.toISOString().slice(0, 10);
  return undefined;
}

export default function ImportPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [fileName, setFileName] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<RowResult[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setErr(null);
    setResults(null);
    setFileName(f.name);

    try {
      const buf = await f.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        defval: "",
      });

      const parsed: Row[] = json
        .map((r) => {
          const phone = normalizeIndianPhone(
            pick(r, ["phone", "phone number", "mobile", "contact", "phone no"])
          );
          const name = pick(r, ["name", "full name", "employee name"]);
          const email = pick(r, ["email", "email address"]);
          const roleRaw = pick(r, ["role", "designation", "type"]);
          const shiftRaw = pick(r, ["shift", "shift time"]);
          const code = pick(r, ["code", "employee code", "emp code", "id"]);
          const dojRaw = pick(r, [
            "date of joining",
            "joining date",
            "doj",
            "date_of_joining",
          ]);
          return {
            phone,
            name,
            email: email || undefined,
            role: normalizeRole(roleRaw),
            shift: normalizeShift(shiftRaw),
            employee_code: code || undefined,
            date_of_joining: normalizeDate(dojRaw),
          };
        })
        .filter((r) => r.phone || r.name);

      if (parsed.length === 0) {
        setErr(
          "No usable rows found. Make sure your file has at least 'Phone' and 'Name' columns."
        );
        return;
      }

      setRows(parsed);
    } catch (ex) {
      setErr("Could not read the file. Make sure it's a valid .xlsx or .csv.");
      console.error(ex);
    }
  }

  async function importAll() {
    setBusy(true);
    setErr(null);
    try {
      const res = await api<{
        total: number;
        created: number;
        skipped: number;
        failed: number;
        results: RowResult[];
      }>("/invitations/bulk", { method: "POST", body: { rows } });
      setResults(res.results);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  const summary = results
    ? {
        created: results.filter((r) => r.status === "created").length,
        skipped: results.filter((r) => r.status === "skipped").length,
        failed: results.filter((r) => r.status === "failed").length,
      }
    : null;

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex items-center justify-between">
        <Link
          href="/admin/employees"
          className="inline-flex items-center gap-1 text-[13px] text-slate-500 hover:text-indigo-600"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Back to employees
        </Link>
      </div>

      <PageHeader
        title="Import employees from Excel"
        subtitle={
          <>
            Upload a <code>.xlsx</code> or <code>.csv</code> file with one row per
            employee. We&apos;ll preview the rows below — nothing is sent until you
            click <b>Import</b>.
          </>
        }
      />

      {/* Spec card */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <ClipboardList className="h-3.5 w-3.5 text-slate-400" strokeWidth={2} />
          Required columns
        </div>
        <p className="mb-3 text-xs text-slate-500">
          Column headers are case-insensitive. Common variations like &quot;Mobile&quot;,
          &quot;Phone Number&quot;, &quot;Joining Date&quot; all work.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-slate-500">
              <tr>
                <th className="text-left pb-1.5 font-semibold uppercase tracking-wide">Column</th>
                <th className="text-left pb-1.5 font-semibold uppercase tracking-wide">Required?</th>
                <th className="text-left pb-1.5 font-semibold uppercase tracking-wide">Notes</th>
              </tr>
            </thead>
            <tbody className="text-slate-700 dark:text-slate-300">
              <tr>
                <td className="py-1 font-mono">Phone</td>
                <td>Required</td>
                <td>10-digit auto-prefixes +91</td>
              </tr>
              <tr>
                <td className="py-1 font-mono">Name</td>
                <td>Required</td>
                <td>Full name</td>
              </tr>
              <tr>
                <td className="py-1 font-mono">Email</td>
                <td>Optional</td>
                <td>For password sign-in</td>
              </tr>
              <tr>
                <td className="py-1 font-mono">Role</td>
                <td>Optional</td>
                <td>employee / manager / hr / admin (default: employee)</td>
              </tr>
              <tr>
                <td className="py-1 font-mono">Shift</td>
                <td>Optional</td>
                <td>morning / evening (default: morning)</td>
              </tr>
              <tr>
                <td className="py-1 font-mono">Employee Code</td>
                <td>Optional</td>
                <td>Auto-generated if blank</td>
              </tr>
              <tr>
                <td className="py-1 font-mono">Date of Joining</td>
                <td>Optional</td>
                <td>YYYY-MM-DD or any standard date</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Picker */}
      <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center">
        <input
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={onFile}
          className="hidden"
          id="file-picker"
        />
        <label
          htmlFor="file-picker"
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
        >
          <Upload className="h-4 w-4" strokeWidth={2} />
          Choose Excel / CSV file
        </label>
        {fileName && (
          <div className="mt-3 text-[13px] text-slate-700 dark:text-slate-300">
            Selected: <span className="font-mono">{fileName}</span> · {rows.length} row(s)
          </div>
        )}
      </div>

      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-[13px] text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      {/* Preview */}
      {rows.length > 0 && !results && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between gap-3 p-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                Preview — {rows.length} row(s)
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                Spot-check the parsed data. Any duplicates by phone will be
                skipped automatically.
              </div>
            </div>
            <button
              onClick={importAll}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
            >
              <Check className="h-4 w-4" strokeWidth={2} />
              {busy ? "Importing…" : `Import ${rows.length} row(s)`}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] min-w-[640px]">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left">Phone</th>
                  <th className="px-3 py-2 text-left">Name</th>
                  <th className="px-3 py-2 text-left">Email</th>
                  <th className="px-3 py-2 text-left">Role</th>
                  <th className="px-3 py-2 text-left">Shift</th>
                  <th className="px-3 py-2 text-left">Code</th>
                  <th className="px-3 py-2 text-left">Joining</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const phoneOk = /^\+\d{10,15}$/.test(r.phone);
                  const nameOk = !!r.name;
                  return (
                    <tr key={i} className="border-b border-slate-100 dark:border-slate-800/60">
                      <td
                        className={`px-3 py-2 font-mono ${
                          phoneOk ? "text-slate-900 dark:text-slate-100" : "text-rose-700 dark:text-rose-300"
                        }`}
                      >
                        {r.phone || "—"}
                      </td>
                      <td
                        className={`px-3 py-2 ${
                          nameOk ? "text-slate-900 dark:text-slate-100" : "text-rose-700 dark:text-rose-300"
                        }`}
                      >
                        {r.name || "—"}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400">{r.email || "—"}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400">{r.role || "employee"}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400">{r.shift || "morning"}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400 font-mono">
                        {r.employee_code || "auto"}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                        {r.date_of_joining || "today"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Result summary */}
      {results && summary && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <ResultStat label="Created" value={summary.created} tone="emerald" />
            <ResultStat label="Skipped" value={summary.skipped} tone="amber" />
            <ResultStat label="Failed" value={summary.failed} tone="rose" />
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Per-row result
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] min-w-[480px]">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-left">Phone</th>
                    <th className="px-3 py-2 text-left">Name</th>
                    <th className="px-3 py-2 text-left">Reason / ID</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((r, i) => (
                    <tr key={i} className="border-b border-slate-100 dark:border-slate-800/60">
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-medium uppercase tracking-wide ${
                            r.status === "created"
                              ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
                              : r.status === "skipped"
                                ? "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300"
                                : "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300"
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-700 dark:text-slate-300">{r.row.phone}</td>
                      <td className="px-3 py-2 text-slate-700 dark:text-slate-300">{r.row.name || "—"}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                        {r.invite_id ? `invite #${r.invite_id}` : r.reason || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              onClick={() => router.push("/admin/employees")}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
            >
              Done — back to employees
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ResultStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "emerald" | "amber" | "rose";
}) {
  const tones: Record<string, string> = {
    emerald: "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300",
    amber: "bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300",
    rose: "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300",
  };
  return (
    <div className={`rounded-xl border p-4 text-center ${tones[tone]}`}>
      <div className="text-xl font-semibold tabular-nums">{value}</div>
      <div className="mt-1 text-xs font-medium uppercase tracking-wide">{label}</div>
    </div>
  );
}
