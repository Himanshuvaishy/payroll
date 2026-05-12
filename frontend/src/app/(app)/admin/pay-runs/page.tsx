"use client";

import { FormEvent, useEffect, useState } from "react";
import { api, type PayRun } from "@/lib/api";

export default function PayRunsAdminPage() {
  const [items, setItems] = useState<PayRun[]>([]);
  const [showForm, setShowForm] = useState(false);

  async function load() {
    const r = await api<{ data: PayRun[] }>("/pay-runs");
    setItems(r.data);
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Pay Runs</h1>
        <button
          onClick={() => setShowForm((v) => !v)}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
        >
          {showForm ? "Cancel" : "New pay run"}
        </button>
      </div>

      {showForm && (
        <NewRun onCreated={() => { setShowForm(false); void load(); }} />
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="overflow-x-auto -mx-5 px-5"><table className="w-full text-sm min-w-[560px]">
          <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wider text-slate-500">
            <tr>
              <th className="pb-2">Period</th>
              <th className="pb-2">Status</th>
              <th className="pb-2">Locked</th>
              <th className="pb-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.id} className="border-b border-slate-200/50">
                <td className="py-2">{r.period_start} → {r.period_end}</td>
                <td className="py-2 uppercase text-xs tracking-wider">{r.status}</td>
                <td className="py-2 text-slate-600">{r.locked_at || "—"}</td>
                <td className="py-2 text-right">
                  <button
                    className="text-xs text-indigo-600 hover:text-indigo-700 mr-3"
                    onClick={async () => {
                      await api(`/pay-runs/${r.id}/generate`, { method: "POST" });
                      await load();
                    }}
                    disabled={r.status !== "draft"}
                  >
                    Generate
                  </button>
                  <button
                    className="text-xs text-amber-600 hover:text-amber-700"
                    onClick={async () => {
                      await api(`/pay-runs/${r.id}/lock`, { method: "POST" });
                      await load();
                    }}
                    disabled={r.status !== "draft"}
                  >
                    Lock
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
    </div>
  );
}

function NewRun({ onCreated }: { onCreated: () => void }) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/pay-runs", {
        method: "POST",
        body: { period_start: start, period_end: end },
      });
      onCreated();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-5 md:grid-cols-3"
    >
      <label className="block">
        <span className="text-xs text-slate-600">Period start</span>
        <input
          type="date"
          value={start}
          onChange={(e) => setStart(e.target.value)}
          required
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-xs text-slate-600">Period end</span>
        <input
          type="date"
          value={end}
          onChange={(e) => setEnd(e.target.value)}
          required
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <div className="flex items-end">
        <button
          disabled={busy}
          className="w-full rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Creating…" : "Create draft"}
        </button>
      </div>
    </form>
  );
}
