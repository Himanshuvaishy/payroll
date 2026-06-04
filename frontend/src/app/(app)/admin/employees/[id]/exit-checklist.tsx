"use client";

/**
 * EXIT CHECKLIST (SOP-01)
 *
 * Shown on /admin/employees/[id] right after Employment Summary when
 * the employee's status is NOT "active" (i.e. resigned/inactive/
 * terminated). Drives the 6-step "Employee Exit Process" handover
 * track from HR Operations SOP-01:
 *
 *   1. Employee Resignation        – acceptance letter
 *   2. Notice Period & Handover    – serve notice, recover shortfall
 *   3. IT & Software Access        – revoke access, collect devices
 *   4. Asset Collection            – ID card, keys, locker
 *   5. Exit Interview              – HR feedback session
 *   6. Full & Final (F&F)          – payslip + relieving letter
 *
 * Each step has multiple checkable items. Admin can:
 *   * Tick / untick items (the "undo" is the same checkbox)
 *   * Edit item text inline (click → edit → blur to save)
 *   * Add a new item under any step
 *   * Remove an item with the × button
 *   * Edit a step's title
 *
 * Changes are persisted to `employees.exit_checklist` (jsonb)
 * via a debounced PATCH /employees/:id. Empty `{}` from the
 * backend → render the default template; saving any change
 * materializes the template into the DB so subsequent loads
 * use the saved copy.
 *
 * Added 2026-06-04 per Himanshu's exit-process PDF request.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  type ExitChecklist,
  type ExitChecklistItem,
  type ExitChecklistStep,
} from "@/lib/api";

// ---- Default template (SOP-01 | HR Operations | Version 1.0) ----
// Lifted verbatim from Himanshu's PDF. Stable IDs so the same item
// stays "checked" even if we rewrite labels later in code (the saved
// blob keeps its IDs; this template is only used to FILL IN missing
// items if a step was edited).
const DEFAULT_TEMPLATE: ExitChecklist = {
  steps: [
    {
      id: "step-1",
      title: "STEP 1 — Employee Resignation",
      items: [
        { id: "i-1-1", text: "Employee submits resignation (email/letter) to Manager & HR", checked: false },
        { id: "i-1-2", text: "HR issues Acceptance Letter confirming last working day within 3 working days", checked: false },
      ],
    },
    {
      id: "step-2",
      title: "STEP 2 — Notice Period & Handover",
      items: [
        { id: "i-2-1", text: "Employee serves full notice period per appointment letter", checked: false },
        { id: "i-2-2", text: "Early release needs Department Head + manager approval; shortfall recovered in F&F", checked: false },
      ],
    },
    {
      id: "step-3",
      title: "STEP 3 — IT & Software Access Removal",
      items: [
        { id: "i-3-1", text: "IT revokes all access on resignation acceptance", checked: false },
        { id: "i-3-2", text: "Remove from: Attendance, Task Manager, email & cloud tools", checked: false },
        { id: "i-3-3", text: "Collect laptop, mobile & IT equipment on or before last working day", checked: false },
      ],
    },
    {
      id: "step-4",
      title: "STEP 4 — Asset Collection",
      items: [
        { id: "i-4-1", text: "Collect: ID card, access card, office keys, parking sticker, locker key", checked: false },
        { id: "i-4-2", text: "Any damage/loss recovered in full and final payment (F&F)", checked: false },
      ],
    },
    {
      id: "step-5",
      title: "STEP 5 — Exit Interview",
      items: [
        { id: "i-5-1", text: "HR conducts exit interview 5–7 days before last working day", checked: false },
        { id: "i-5-2", text: "Confidential — covers feedback on role, team & culture", checked: false },
      ],
    },
    {
      id: "step-6",
      title: "STEP 6 — Full & Final (F&F) Settlement",
      items: [
        { id: "i-6-1", text: "Payroll calculates: final salary + leave encashment + reimbursements − deductions", checked: false },
        { id: "i-6-2", text: "HR issues: Relieving Letter, Experience Certificate & PF Transfer Form", checked: false },
      ],
    },
  ],
};

// Normalize whatever the backend returns to a guaranteed-valid
// ExitChecklist. Empty `{}` from a never-edited employee → default
// template. Partially-saved blob → use as-is, the admin's edits win.
function hydrate(raw: unknown): ExitChecklist {
  if (
    raw &&
    typeof raw === "object" &&
    "steps" in raw &&
    Array.isArray((raw as ExitChecklist).steps) &&
    (raw as ExitChecklist).steps.length > 0
  ) {
    return raw as ExitChecklist;
  }
  // Deep copy so the caller can mutate freely.
  return JSON.parse(JSON.stringify(DEFAULT_TEMPLATE)) as ExitChecklist;
}

// Stable progress counter: "X / Y completed".
function progress(c: ExitChecklist): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const s of c.steps) {
    for (const it of s.items) {
      total += 1;
      if (it.checked) done += 1;
    }
  }
  return { done, total };
}

type SaveState = "idle" | "saving" | "saved" | "error";

export function ExitChecklist({
  employeeId,
  initial,
  canEdit,
}: {
  employeeId: number;
  initial: unknown;
  // HR is view-only across the rest of /admin/employees/[id] — keep
  // the same boundary here. Owner/admin can edit + tick; HR sees a
  // read-only snapshot.
  canEdit: boolean;
}) {
  const [state, setState] = useState<ExitChecklist>(() => hydrate(initial));
  const [saveState, setSaveState] = useState<SaveState>("idle");
  // Hold off the very first save — the initial state is identical to
  // what's in the DB; saving it on mount would be a wasted round-trip.
  const isFirstRender = useRef(true);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(0);

  const { done, total } = useMemo(() => progress(state), [state]);
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);

  // Debounced autosave: every change schedules a PATCH 500ms later;
  // a rapid burst of toggles coalesces into one request.
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    if (!canEdit) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);

    saveTimer.current = setTimeout(async () => {
      setSaveState("saving");
      const seq = ++inFlight.current;
      try {
        await api(`/employees/${employeeId}`, {
          method: "PATCH",
          body: { exit_checklist: state },
        });
        if (seq === inFlight.current) setSaveState("saved");
      } catch {
        if (seq === inFlight.current) setSaveState("error");
      }
    }, 500);

    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [state, employeeId, canEdit]);

  // Clear the "saved ✓" pill back to idle after a couple seconds so
  // it doesn't sit there forever.
  useEffect(() => {
    if (saveState !== "saved") return;
    const t = setTimeout(() => setSaveState("idle"), 1800);
    return () => clearTimeout(t);
  }, [saveState]);

  function patchItem(stepId: string, itemId: string, change: Partial<ExitChecklistItem>) {
    setState((prev) => ({
      steps: prev.steps.map((s) =>
        s.id !== stepId
          ? s
          : {
              ...s,
              items: s.items.map((it) => (it.id !== itemId ? it : { ...it, ...change })),
            }
      ),
    }));
  }

  function patchStep(stepId: string, change: Partial<ExitChecklistStep>) {
    setState((prev) => ({
      steps: prev.steps.map((s) => (s.id !== stepId ? s : { ...s, ...change })),
    }));
  }

  function addItem(stepId: string) {
    const newId = `i-${stepId.replace("step-", "")}-${Date.now()}`;
    setState((prev) => ({
      steps: prev.steps.map((s) =>
        s.id !== stepId
          ? s
          : { ...s, items: [...s.items, { id: newId, text: "New item — click to edit", checked: false }] }
      ),
    }));
  }

  function removeItem(stepId: string, itemId: string) {
    setState((prev) => ({
      steps: prev.steps.map((s) =>
        s.id !== stepId ? s : { ...s, items: s.items.filter((it) => it.id !== itemId) }
      ),
    }));
  }

  function resetToDefault() {
    if (!confirm("Replace the current checklist with the default template? Existing ticks will be cleared.")) return;
    setState(JSON.parse(JSON.stringify(DEFAULT_TEMPLATE)) as ExitChecklist);
  }

  return (
    <section className="rounded-2xl border border-amber-200 dark:border-amber-900/40 bg-amber-50/40 dark:bg-amber-950/10 p-6 shadow-sm">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-amber-200/60 dark:border-amber-900/40 pb-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-amber-900 dark:text-amber-200">
            Exit Checklist
          </h2>
          <p className="mt-0.5 text-xs text-amber-800/80 dark:text-amber-300/70">
            SOP-01 | HR Operations | tracks resignation → F&F handover. Edits autosave.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SavePill state={saveState} />
          {canEdit && (
            <button
              type="button"
              onClick={resetToDefault}
              className="rounded-md border border-amber-300 dark:border-amber-900 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/40"
              title="Replace with the default 6-step template"
            >
              ↻ Reset
            </button>
          )}
        </div>
      </div>

      {/* Progress bar */}
      <div className="mb-5">
        <div className="mb-1 flex items-center justify-between text-[11px] text-amber-800 dark:text-amber-200">
          <span className="font-mono">
            {done} / {total} completed
          </span>
          <span className="font-mono">{pct}%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-200/60 dark:bg-amber-900/40">
          <div
            className="h-full rounded-full bg-emerald-500 dark:bg-emerald-400 transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="space-y-5">
        {state.steps.map((step) => (
          <StepBlock
            key={step.id}
            step={step}
            canEdit={canEdit}
            onItemChange={(itemId, change) => patchItem(step.id, itemId, change)}
            onStepChange={(change) => patchStep(step.id, change)}
            onAddItem={() => addItem(step.id)}
            onRemoveItem={(itemId) => removeItem(step.id, itemId)}
          />
        ))}
      </div>
    </section>
  );
}

function SavePill({ state }: { state: SaveState }) {
  if (state === "idle") return null;
  const label =
    state === "saving" ? "Saving…" : state === "saved" ? "Saved ✓" : "Save failed";
  const tone =
    state === "saving"
      ? "border-amber-300 text-amber-700 dark:text-amber-300"
      : state === "saved"
        ? "border-emerald-300 text-emerald-700 dark:text-emerald-300"
        : "border-rose-300 text-rose-700 dark:text-rose-300";
  return (
    <span className={`rounded-md border ${tone} bg-white/70 dark:bg-slate-900/40 px-2 py-0.5 text-[10px]`}>
      {label}
    </span>
  );
}

function StepBlock({
  step,
  canEdit,
  onItemChange,
  onStepChange,
  onAddItem,
  onRemoveItem,
}: {
  step: ExitChecklistStep;
  canEdit: boolean;
  onItemChange: (itemId: string, change: Partial<ExitChecklistItem>) => void;
  onStepChange: (change: Partial<ExitChecklistStep>) => void;
  onAddItem: () => void;
  onRemoveItem: (itemId: string) => void;
}) {
  const allDone =
    step.items.length > 0 && step.items.every((it) => it.checked);

  return (
    <div className="rounded-xl border border-amber-200/70 dark:border-amber-900/40 bg-white dark:bg-slate-900/60 p-4">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <EditableText
          value={step.title}
          canEdit={canEdit}
          onChange={(v) => onStepChange({ title: v })}
          className={`text-[11px] font-semibold uppercase tracking-wider ${
            allDone ? "text-emerald-700 dark:text-emerald-400" : "text-indigo-700 dark:text-indigo-300"
          }`}
        />
        {allDone && (
          <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/40 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
            All done
          </span>
        )}
      </div>

      <ul className="space-y-1.5">
        {step.items.map((it) => (
          <li key={it.id} className="group flex items-start gap-2.5">
            <input
              type="checkbox"
              checked={it.checked}
              disabled={!canEdit}
              onChange={(e) => onItemChange(it.id, { checked: e.target.checked })}
              className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            />
            <EditableText
              value={it.text}
              canEdit={canEdit}
              multiline
              onChange={(v) => onItemChange(it.id, { text: v })}
              className={`flex-1 text-sm leading-snug ${
                it.checked
                  ? "text-slate-400 line-through dark:text-slate-500"
                  : "text-slate-700 dark:text-slate-200"
              }`}
            />
            {canEdit && (
              <button
                type="button"
                onClick={() => onRemoveItem(it.id)}
                className="opacity-0 transition group-hover:opacity-100 text-slate-400 hover:text-rose-500 text-sm leading-none px-1"
                title="Remove this item"
                aria-label="Remove item"
              >
                ×
              </button>
            )}
          </li>
        ))}
      </ul>

      {canEdit && (
        <button
          type="button"
          onClick={onAddItem}
          className="mt-3 rounded-md border border-dashed border-slate-300 dark:border-slate-600 bg-transparent px-2.5 py-1 text-[11px] text-slate-500 dark:text-slate-400 hover:border-indigo-300 hover:text-indigo-600"
        >
          + Add item
        </button>
      )}
    </div>
  );
}

/** Click-to-edit text. Renders as plain text by default; switches to a
 *  textarea (multiline) or input on click; commits on blur or Enter
 *  (Shift+Enter inserts a newline in multiline mode). Empty values
 *  revert to the prior value so a stray click can't blank the row. */
function EditableText({
  value,
  onChange,
  canEdit,
  className,
  multiline,
}: {
  value: string;
  onChange: (next: string) => void;
  canEdit: boolean;
  className?: string;
  multiline?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  function commit() {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) onChange(trimmed);
    else setDraft(value);
  }

  if (!canEdit) {
    return <span className={className}>{value}</span>;
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className={`${className} cursor-text text-left hover:bg-amber-100/50 dark:hover:bg-amber-950/30 rounded px-1 -mx-1`}
      >
        {value}
      </button>
    );
  }

  if (multiline) {
    return (
      <textarea
        autoFocus
        rows={2}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            setDraft(value);
            setEditing(false);
          }
        }}
        className={`${className} w-full rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-1 py-0.5 focus:outline-none focus:ring-1 focus:ring-amber-400`}
      />
    );
  }

  return (
    <input
      autoFocus
      type="text"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          setDraft(value);
          setEditing(false);
        }
      }}
      className={`${className} rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-1 py-0.5 focus:outline-none focus:ring-1 focus:ring-amber-400`}
    />
  );
}
