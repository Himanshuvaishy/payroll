"use client";

import { FormEvent, useEffect, useState } from "react";
import { api, type Claim } from "@/lib/api";
import { useAuth } from "@/lib/auth";

type View = "all" | "mine";

export default function ReimbursementsPage() {
  const { me } = useAuth();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [items, setItems] = useState<Claim[]>([]);
  const [view, setView] = useState<View>(isAdmin ? "all" : "mine");
  const [showForm, setShowForm] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  async function load() {
    const qs = view === "mine" ? "?mine=true" : "";
    const r = await api<{ data: Claim[] }>(`/reimbursements${qs}`);
    setItems(r.data);
  }

  useEffect(() => {
    if (!me) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, me]);

  async function setStatus(id: number, status: "approved" | "rejected" | "paid") {
    setBusyId(id);
    try {
      await api(`/reimbursements/${id}`, { method: "PATCH", body: { status } });
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  const counts = {
    pending: items.filter((c) => c.status === "pending").length,
    approved: items.filter((c) => c.status === "approved").length,
    rejected: items.filter((c) => c.status === "rejected").length,
    paid: items.filter((c) => c.status === "paid").length,
  };
  const pendingTotal = items
    .filter((c) => c.status === "pending")
    .reduce((s, c) => s + Number(c.amount || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Reimbursements</h1>
          {isAdmin && view === "all" && (
            <p className="mt-1 text-xs text-slate-600">
              {counts.pending} pending · ₹
              {pendingTotal.toLocaleString("en-IN")} awaiting your approval
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-xs">
              <ViewTab active={view === "all"} onClick={() => setView("all")}>
                All claims
              </ViewTab>
              <ViewTab active={view === "mine"} onClick={() => setView("mine")}>
                My claims
              </ViewTab>
            </div>
          )}
          <button
            onClick={() => setShowForm((v) => !v)}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
          >
            {showForm ? "Cancel" : "New claim"}
          </button>
        </div>
      </div>

      {isAdmin && view === "all" && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="Pending" value={counts.pending} tone="amber" />
          <StatCard label="Approved" value={counts.approved} tone="emerald" />
          <StatCard label="Paid" value={counts.paid} tone="indigo" />
          <StatCard label="Rejected" value={counts.rejected} tone="rose" />
        </div>
      )}

      {showForm && <NewClaimForm onCreated={() => { setShowForm(false); void load(); }} />}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        {items.length === 0 ? (
          <p className="text-sm text-slate-600">
            No claims {view === "mine" ? "from you yet" : "submitted yet"}.
          </p>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-sm min-w-[720px]">
              <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="pb-2">Date</th>
                  {isAdmin && view === "all" && <th className="pb-2">Employee</th>}
                  <th className="pb-2">Category</th>
                  <th className="pb-2">Description</th>
                  <th className="pb-2 text-right">Amount</th>
                  <th className="pb-2">Status</th>
                  {isAdmin && view === "all" && <th className="pb-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id} className="border-b border-slate-200/50">
                    <td className="py-2 text-slate-600">
                      {new Date(c.inserted_at).toLocaleDateString()}
                    </td>
                    {isAdmin && view === "all" && (
                      <td className="py-2">
                        <div className="font-medium">{c.employee?.name || "—"}</div>
                        <div className="text-xs text-slate-600 font-mono">
                          {c.employee?.employee_code}
                        </div>
                      </td>
                    )}
                    <td className="py-2">{c.category}</td>
                    <td className="py-2 text-slate-600">{c.description || "—"}</td>
                    <td className="py-2 text-right font-medium">
                      ₹{Number(c.amount).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2">
                      <StatusPill status={c.status} />
                    </td>
                    {isAdmin && view === "all" && (
                      <td className="py-2 text-right whitespace-nowrap">
                        {c.status === "pending" && (
                          <>
                            <button
                              disabled={busyId === c.id}
                              onClick={() => setStatus(c.id, "approved")}
                              className="text-xs text-emerald-700 hover:text-emerald-700 mr-3 disabled:opacity-50"
                            >
                              Approve
                            </button>
                            <button
                              disabled={busyId === c.id}
                              onClick={() => setStatus(c.id, "rejected")}
                              className="text-xs text-rose-700 hover:text-rose-700 disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {c.status === "approved" && (
                          <button
                            disabled={busyId === c.id}
                            onClick={() => setStatus(c.id, "paid")}
                            className="text-xs text-indigo-600 hover:text-indigo-700 disabled:opacity-50"
                          >
                            Mark paid
                          </button>
                        )}
                        {(c.status === "rejected" || c.status === "paid") && (
                          <span className="text-xs text-slate-500">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function ViewTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 transition ${
        active ? "bg-indigo-100 text-indigo-700" : "text-slate-600 hover:text-slate-800"
      }`}
    >
      {children}
    </button>
  );
}

function StatCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "amber" | "emerald" | "indigo" | "rose";
}) {
  const palette = {
    amber: "border-amber-200 bg-amber-50 text-amber-700",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
    indigo: "border-indigo-200 bg-indigo-50 text-indigo-700",
    rose: "border-rose-200 bg-rose-50 text-rose-700",
  }[tone];
  return (
    <div className={`rounded-xl border ${palette} p-4`}>
      <div className="text-[11px] uppercase tracking-wider opacity-80">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const cls =
    status === "approved"
      ? "bg-emerald-100 text-emerald-700"
      : status === "rejected"
        ? "bg-rose-100 text-rose-700"
        : status === "paid"
          ? "bg-indigo-100 text-indigo-700"
          : "bg-amber-100 text-amber-600";
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${cls}`}>
      {status}
    </span>
  );
}

function NewClaimForm({ onCreated }: { onCreated: () => void }) {
  const [category, setCategory] = useState("Travel");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api("/reimbursements", {
        method: "POST",
        body: { category, amount, description },
      });
      onCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not submit");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-5 md:grid-cols-4"
    >
      <label className="block">
        <span className="text-xs text-slate-600">Category</span>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        >
          {["Travel", "Meals", "Internet", "Other"].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="text-xs text-slate-600">Amount (₹)</span>
        <input
          type="number"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          required
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <label className="block md:col-span-2">
        <span className="text-xs text-slate-600">Description</span>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      {err && (
        <div className="md:col-span-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {err}
        </div>
      )}
      <div className="md:col-span-4">
        <button
          disabled={busy}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Submitting…" : "Submit claim"}
        </button>
      </div>
    </form>
  );
}
