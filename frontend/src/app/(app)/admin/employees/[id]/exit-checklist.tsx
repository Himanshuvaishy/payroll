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
import { useDialog } from "@/components/ui/dialog";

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

// Stable progress counter: "X / Y completed" — ignores items the
// admin marked Not Applicable so the headline number isn't dragged
// down by inapplicable rows (e.g. "Collect laptop" for a kitchen
// employee who never had one). Step-level N/A folds the entire
// step out — its items don't count for `total` or `na`.
function progress(c: ExitChecklist): { done: number; total: number; na: number; naSteps: number } {
  let done = 0;
  let total = 0;
  let na = 0;
  let naSteps = 0;
  for (const s of c.steps) {
    if (s.not_applicable) {
      naSteps += 1;
      continue;
    }
    for (const it of s.items) {
      if (it.not_applicable) {
        na += 1;
        continue;
      }
      total += 1;
      if (it.checked) done += 1;
    }
  }
  return { done, total, na, naSteps };
}

// Sort steps so applicable steps stay in declared order and N/A
// steps sink to the bottom. We rely on the array index for stability
// because step IDs aren't numeric (e.g. "step-1", "step-2").
function sortSteps(steps: ExitChecklistStep[]): ExitChecklistStep[] {
  return steps
    .map((s, i) => ({ s, i }))
    .sort((a, b) => {
      const aBucket = a.s.not_applicable ? 1 : 0;
      const bBucket = b.s.not_applicable ? 1 : 0;
      if (aBucket !== bBucket) return aBucket - bBucket;
      return a.i - b.i; // stable order inside each bucket
    })
    .map((x) => x.s);
}

// Split a step's items into the two buckets the UI renders:
//   * applicable — pending + done, sorted pending → done so admin's
//                  eye lands on the work-left-to-do first.
//   * notApplicable — collapsed behind a single "X items N/A — Show"
//                     strip at the bottom of the step.
function partitionItems(items: ExitChecklistItem[]): {
  applicable: ExitChecklistItem[];
  notApplicable: ExitChecklistItem[];
} {
  const applicable: ExitChecklistItem[] = [];
  const notApplicable: ExitChecklistItem[] = [];
  for (const it of items) {
    if (it.not_applicable) notApplicable.push(it);
    else applicable.push(it);
  }
  applicable.sort((a, b) => {
    const aBucket = a.checked ? 1 : 0;
    const bBucket = b.checked ? 1 : 0;
    return aBucket - bBucket;
  });
  return { applicable, notApplicable };
}

type SaveState = "idle" | "saving" | "saved" | "error";

// In-memory undo trail for the most-recent item deletion. Lives in
// component state only — surviving a reload isn't useful here because
// the "Restore template items" button covers that case. The pill
// auto-dismisses after UNDO_WINDOW_MS so it doesn't pile up.
const UNDO_WINDOW_MS = 8000;
type PendingUndo = {
  stepId: string;
  item: ExitChecklistItem;
  // Original index so the restored item lands back in its old slot
  // (instead of being appended at the bottom of the list).
  index: number;
};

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
  const { confirm } = useDialog();
  const [state, setState] = useState<ExitChecklist>(() => hydrate(initial));
  const [saveState, setSaveState] = useState<SaveState>("idle");
  // Most-recent deletion. While set, the UI shows an "Item deleted —
  // Undo" pill the admin can tap to restore. Cleared automatically
  // after UNDO_WINDOW_MS or when another delete supersedes it.
  const [pendingUndo, setPendingUndo] = useState<PendingUndo | null>(null);
  // Hold off the very first save — the initial state is identical to
  // what's in the DB; saving it on mount would be a wasted round-trip.
  const isFirstRender = useRef(true);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(0);

  const { done, total, na, naSteps } = useMemo(() => progress(state), [state]);
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  const orderedSteps = useMemo(() => sortSteps(state.steps), [state.steps]);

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

  /** Flip the not_applicable flag on a whole step. When marking N/A
   *  we DON'T touch individual item state — the admin might mark a
   *  step N/A by mistake and want to revert without losing their
   *  ticks. Step sinks to the bottom + collapses; "↺ Mark required"
   *  inside brings it back to its original position.  */
  function toggleStepNotApplicable(stepId: string) {
    setState((prev) => ({
      steps: prev.steps.map((s) =>
        s.id !== stepId ? s : { ...s, not_applicable: !s.not_applicable }
      ),
    }));
  }

  /** Flip the "not applicable" flag on a single item. When marking
   *  N/A we also clear `checked` (a checked item that's no longer
   *  relevant shouldn't claim a tick). When un-marking, the item
   *  comes back as "pending" with whatever text it had.  */
  function toggleNotApplicable(stepId: string, itemId: string) {
    setState((prev) => ({
      steps: prev.steps.map((s) => {
        if (s.id !== stepId) return s;
        return {
          ...s,
          items: s.items.map((it) => {
            if (it.id !== itemId) return it;
            const next = !it.not_applicable;
            return {
              ...it,
              not_applicable: next,
              checked: next ? false : it.checked,
            };
          }),
        };
      }),
    }));
  }

  /** Bulk-unmark every N/A item inside a step — one tap to bring
   *  everything back to the active list. Useful when an admin
   *  toggles a few items off and then realises the whole batch
   *  should still apply.  */
  function restoreAllNaInStep(stepId: string) {
    setState((prev) => ({
      steps: prev.steps.map((s) => {
        if (s.id !== stepId) return s;
        return {
          ...s,
          items: s.items.map((it) =>
            it.not_applicable ? { ...it, not_applicable: false } : it
          ),
        };
      }),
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
    // Stash the removed item so the "Undo" pill can restore it in
    // the same slot. We track index because list order matters
    // semantically (steps 1-6 reflect process order; items inside
    // a step often build on each other).
    setState((prev) => {
      const step = prev.steps.find((s) => s.id === stepId);
      if (step) {
        const idx = step.items.findIndex((it) => it.id === itemId);
        const itm = step.items[idx];
        if (itm) {
          setPendingUndo({ stepId, item: itm, index: idx });
          if (undoTimer.current) clearTimeout(undoTimer.current);
          undoTimer.current = setTimeout(() => setPendingUndo(null), UNDO_WINDOW_MS);
        }
      }
      return {
        steps: prev.steps.map((s) =>
          s.id !== stepId ? s : { ...s, items: s.items.filter((it) => it.id !== itemId) }
        ),
      };
    });
  }

  function undoRemove() {
    if (!pendingUndo) return;
    const { stepId, item, index } = pendingUndo;
    setState((prev) => ({
      steps: prev.steps.map((s) => {
        if (s.id !== stepId) return s;
        // Already restored or step missing? Drop into a sane slot.
        if (s.items.some((it) => it.id === item.id)) return s;
        const next = [...s.items];
        const safeIdx = Math.min(Math.max(index, 0), next.length);
        next.splice(safeIdx, 0, item);
        return { ...s, items: next };
      }),
    }));
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setPendingUndo(null);
  }

  /** Re-add any default-template items that are missing from the
   *  current state, preserving existing ticks + edits. Safer than
   *  Reset — only fills gaps, doesn't overwrite. Good for "I deleted
   *  something yesterday and want it back" cases. */
  function restoreTemplateItems() {
    setState((prev) => {
      const byStep = new Map(prev.steps.map((s) => [s.id, s]));
      const merged: ExitChecklistStep[] = DEFAULT_TEMPLATE.steps.map((tmplStep) => {
        const cur = byStep.get(tmplStep.id);
        if (!cur) {
          // Whole step missing — drop the template version in.
          return JSON.parse(JSON.stringify(tmplStep)) as ExitChecklistStep;
        }
        const existingIds = new Set(cur.items.map((it) => it.id));
        const restored = [...cur.items];
        // Re-insert each missing template item at its original index
        // so the order matches the printed SOP.
        tmplStep.items.forEach((tmplItem, idx) => {
          if (!existingIds.has(tmplItem.id)) {
            const safeIdx = Math.min(idx, restored.length);
            restored.splice(safeIdx, 0, { ...tmplItem });
          }
        });
        return { ...cur, items: restored };
      });
      // Preserve any extra custom steps the admin added (unlikely but
      // possible if we expose "Add step" later) — they tail the list.
      for (const s of prev.steps) {
        if (!DEFAULT_TEMPLATE.steps.some((t) => t.id === s.id)) merged.push(s);
      }
      return { steps: merged };
    });
  }

  async function resetToDefault() {
    if (
      !(await confirm({
        title: "Replace the current checklist with the default template? Existing ticks will be cleared.",
        tone: "danger",
      }))
    )
      return;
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
            <>
              <button
                type="button"
                onClick={restoreTemplateItems}
                className="rounded-md border border-emerald-300 dark:border-emerald-900 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/40"
                title="Re-add any default items you've deleted (keeps existing ticks)"
              >
                ↺ Restore template items
              </button>
              <button
                type="button"
                onClick={resetToDefault}
                className="rounded-md border border-amber-300 dark:border-amber-900 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/40"
                title="Replace with the default 6-step template — clears existing ticks"
              >
                ↻ Reset all
              </button>
            </>
          )}
        </div>
      </div>

      {/* Tip banner — telegraphs the click-to-edit behaviour. Without
          this banner the items look like static text and admins miss
          the inline-edit feature entirely. Only shown while editing
          is allowed (HR sees a clean read-only view). */}
      {canEdit && (
        <div className="mb-3 rounded-lg border border-amber-200/70 dark:border-amber-900/40 bg-amber-100/40 dark:bg-amber-950/20 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
          💡 Tip: <span className="font-medium">click any item or step title to edit</span>. Hover an item for <span className="font-mono">🚫 N/A</span> / <span className="font-mono">×</span> · hover a step header for <span className="font-mono">🚫 Skip step</span> — N/A steps sink to the bottom with a &ldquo;Not required for this employee&rdquo; tile and stop counting. All changes autosave.
        </div>
      )}

      {/* Transient Undo pill — sits right under the header for the
          UNDO_WINDOW_MS window after a delete. Tap to put the item
          back in its original slot. Auto-dismisses if ignored. */}
      {pendingUndo && (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs">
          <span className="truncate text-slate-700 dark:text-slate-200">
            Item deleted: <span className="font-medium">&ldquo;{pendingUndo.item.text}&rdquo;</span>
          </span>
          <button
            type="button"
            onClick={undoRemove}
            className="shrink-0 rounded-md bg-indigo-500 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-400"
          >
            Undo
          </button>
        </div>
      )}

      {/* Progress bar */}
      <div className="mb-5">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono">
              {done} / {total} completed
            </span>
            {na > 0 && (
              <span className="rounded-full bg-slate-200 dark:bg-slate-700 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                {na} item{na === 1 ? "" : "s"} N/A
              </span>
            )}
            {naSteps > 0 && (
              <span className="rounded-full bg-slate-200 dark:bg-slate-700 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                {naSteps} step{naSteps === 1 ? "" : "s"} N/A
              </span>
            )}
          </div>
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
        {orderedSteps.map((step) => (
          <StepBlock
            key={step.id}
            step={step}
            canEdit={canEdit}
            onItemChange={(itemId, change) => patchItem(step.id, itemId, change)}
            onStepChange={(change) => patchStep(step.id, change)}
            onAddItem={() => addItem(step.id)}
            onRemoveItem={(itemId) => removeItem(step.id, itemId)}
            onToggleNA={(itemId) => toggleNotApplicable(step.id, itemId)}
            onToggleStepNA={() => toggleStepNotApplicable(step.id)}
            onRestoreAllNa={() => restoreAllNaInStep(step.id)}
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
  onToggleNA,
  onToggleStepNA,
  onRestoreAllNa,
}: {
  step: ExitChecklistStep;
  canEdit: boolean;
  onItemChange: (itemId: string, change: Partial<ExitChecklistItem>) => void;
  onStepChange: (change: Partial<ExitChecklistStep>) => void;
  onAddItem: () => void;
  onRemoveItem: (itemId: string) => void;
  onToggleNA: (itemId: string) => void;
  onToggleStepNA: () => void;
  onRestoreAllNa: () => void;
}) {
  const stepNa = !!step.not_applicable;
  const { applicable, notApplicable } = partitionItems(step.items);
  // "All done" = every applicable item is checked. N/A items don't
  // block the green badge — they're effectively closed-out.
  const allDone = applicable.length > 0 && applicable.every((it) => it.checked);
  const naCount = notApplicable.length;
  // N/A items live in a collapsed strip at the bottom of the step.
  // Default = collapsed; admin clicks "Show" to peek (or to re-apply
  // them with the ↺ Applicable button).
  const [naOpen, setNaOpen] = useState(false);

  // Step-level N/A: render a compact "this whole step is not
  // required for this employee" tile and stop. The admin can flip
  // it back with the ↺ button on this same tile.
  if (stepNa) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 p-4 flex flex-wrap items-center justify-between gap-3 opacity-90">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 line-through">
            {step.title}
          </div>
          <div className="mt-0.5 text-[11px] italic text-slate-500 dark:text-slate-400">
            🚫 Not required for this employee — entire step skipped, doesn&rsquo;t count toward progress.
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={onToggleStepNA}
            className="shrink-0 rounded-md border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30"
            title="Bring this step back into the active checklist"
          >
            ↺ Mark required
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="group/step rounded-xl border border-amber-200/70 dark:border-amber-900/40 bg-white dark:bg-slate-900/60 p-4">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <EditableText
          value={step.title}
          canEdit={canEdit}
          onChange={(v) => onStepChange({ title: v })}
          className={`text-[11px] font-semibold uppercase tracking-wider ${
            allDone ? "text-emerald-700 dark:text-emerald-400" : "text-indigo-700 dark:text-indigo-300"
          }`}
        />
        <div className="flex items-center gap-1.5">
          {naCount > 0 && (
            <span
              className="rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400"
              title={`${naCount} item${naCount === 1 ? "" : "s"} marked Not Applicable`}
            >
              {naCount} N/A
            </span>
          )}
          {allDone && (
            <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/40 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
              All done
            </span>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={onToggleStepNA}
              className="opacity-0 transition group-hover/step:opacity-100 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-1.5 py-0.5 text-[10px] leading-none text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
              title="Mark this entire step as Not Applicable for this employee — step sinks to the bottom and stops counting"
            >
              🚫 Skip step
            </button>
          )}
        </div>
      </div>

      {/* Applicable items — pending → done. N/A items are HIDDEN from
          this list (they live in the collapsible strip below). This
          keeps the active checklist clean for the admin's eye. */}
      <ul className="space-y-1.5">
        {applicable.map((it) => (
          <ItemRow
            key={it.id}
            item={it}
            canEdit={canEdit}
            onChange={(change) => onItemChange(it.id, change)}
            onRemove={() => onRemoveItem(it.id)}
            onToggleNA={() => onToggleNA(it.id)}
          />
        ))}
      </ul>

      {/* Collapsed N/A strip — sits at the bottom of the step.
          Shows item titles inline (truncated) so admins can SEE
          what's hidden without expanding. Two action buttons:
          ▸ Show toggles the full editable list; ↺ Restore all
          unmarks everything in one click so an accidental N/A
          spree is one tap away from being reverted. */}
      {naCount > 0 && (
        <div className="mt-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="text-rose-400 dark:text-rose-300 shrink-0">🚫</span>
              <span className="font-medium shrink-0">
                {naCount} item{naCount === 1 ? "" : "s"} marked Not Applicable:
              </span>
              <span className="min-w-0 truncate italic text-slate-500 dark:text-slate-400" title={notApplicable.map((it) => it.text).join(" · ")}>
                {notApplicable.map((it) => it.text).join(" · ")}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {canEdit && (
                <button
                  type="button"
                  onClick={onRestoreAllNa}
                  className="rounded-md border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30"
                  title="Bring all N/A items in this step back to the active list"
                >
                  ↺ Restore all
                </button>
              )}
              <button
                type="button"
                onClick={() => setNaOpen((v) => !v)}
                className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-0.5 text-[10px] font-mono text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
                aria-expanded={naOpen}
              >
                {naOpen ? "▾ Hide" : "▸ Show"}
              </button>
            </div>
          </div>
          {naOpen && (
            <ul className="space-y-1 border-t border-slate-200 dark:border-slate-700 px-3 py-2">
              {notApplicable.map((it) => (
                <ItemRow
                  key={it.id}
                  item={it}
                  canEdit={canEdit}
                  onChange={(change) => onItemChange(it.id, change)}
                  onRemove={() => onRemoveItem(it.id)}
                  onToggleNA={() => onToggleNA(it.id)}
                />
              ))}
            </ul>
          )}
        </div>
      )}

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

// Single checklist row — same shape whether it's an applicable item
// or sitting inside the N/A drawer. The N/A flag flips styling +
// disables the checkbox + swaps the toggle button label.
function ItemRow({
  item,
  canEdit,
  onChange,
  onRemove,
  onToggleNA,
}: {
  item: ExitChecklistItem;
  canEdit: boolean;
  onChange: (change: Partial<ExitChecklistItem>) => void;
  onRemove: () => void;
  onToggleNA: () => void;
}) {
  const na = !!item.not_applicable;
  return (
    <li
      className={`group flex items-start gap-2.5 rounded-md px-1 py-0.5 ${
        na ? "bg-transparent" : ""
      }`}
    >
      <input
        type="checkbox"
        checked={item.checked}
        disabled={!canEdit || na}
        onChange={(e) => onChange({ checked: e.target.checked })}
        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-30"
      />
      <div className="flex-1 min-w-0">
        <EditableText
          value={item.text}
          canEdit={canEdit}
          multiline
          onChange={(v) => onChange({ text: v })}
          className={`text-sm leading-snug ${
            na
              ? "text-slate-400 dark:text-slate-500 line-through italic"
              : item.checked
                ? "text-slate-400 line-through dark:text-slate-500"
                : "text-slate-700 dark:text-slate-200"
          }`}
        />
      </div>
      {canEdit && (
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onToggleNA}
            className={`opacity-0 transition group-hover:opacity-100 rounded-md border px-1.5 py-0.5 text-[10px] leading-none ${
              na
                ? "border-indigo-300 dark:border-indigo-700 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30"
                : "border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
            }`}
            title={na ? "Bring this item back into the active checklist" : "Mark this item as Not Applicable for this employee"}
          >
            {na ? "↺ Applicable" : "🚫 N/A"}
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="opacity-0 transition group-hover:opacity-100 text-slate-400 hover:text-rose-500 text-sm leading-none px-1"
            title="Remove this item entirely"
            aria-label="Remove item"
          >
            ×
          </button>
        </div>
      )}
    </li>
  );
}

/** Click-to-edit text. Renders as plain text by default; switches to a
 *  textarea (multiline) or input on click; commits on blur or Enter
 *  (Shift+Enter inserts a newline in multiline mode). Empty values
 *  revert to the prior value so a stray click can't blank the row.
 *
 *  When editable: shows an inline ✏️ icon + dashed underline on hover
 *  + a "Click to edit" tooltip so the admin can SEE that the row is
 *  not just static text. Without this hint admins were missing the
 *  feature entirely. */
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
        title="Click to edit"
        className={`${className} group/edit inline-flex items-baseline gap-1.5 cursor-text text-left rounded px-1 -mx-1 border border-transparent hover:border-amber-300 dark:hover:border-amber-700 hover:bg-amber-100/50 dark:hover:bg-amber-950/30 transition`}
      >
        <span className="underline decoration-dotted decoration-amber-400/60 underline-offset-2 group-hover/edit:decoration-amber-500">
          {value}
        </span>
        <span
          aria-hidden
          className="text-[10px] text-amber-500/70 dark:text-amber-400/70 opacity-60 group-hover/edit:opacity-100 transition shrink-0"
        >
          ✏️ edit
        </span>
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
