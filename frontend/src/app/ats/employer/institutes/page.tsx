"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { getAtsToken } from "@/lib/api";

/**
 * Employer → Institutes. Shared directory of culinary / hotel-management
 * colleges HR sources campus hires from. Backend: Thn.Institutes +
 * ThnWeb.Employer.InstituteController (routes under
 * /api/ats/employer/institutes).
 *
 * Layout mirrors THN India's employer Institutes screen:
 *   - accordion rows (collapsed: name · location · "N ph · M em"),
 *   - expand → address / phones / emails + Edit / Merge into… / Delete,
 *   - Add dialog supports a single entry OR bulk (paste / xlsx / csv /
 *     json file) via the backend's fuzzy-dedup import endpoint.
 */

type Institute = {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  phones: string[];
  emails: string[];
  comments: string | null;
};

type ItemDraft = {
  name: string;
  city?: string | null;
  state?: string | null;
  address?: string | null;
  phones: string[];
  emails: string[];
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
    /* 204 / empty */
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

const EMAIL_RE = /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g;

function uniq(xs: string[]): string[] {
  return Array.from(new Set(xs.map((s) => s.trim()).filter(Boolean)));
}

// Route emails out of a free-text contact cell, leave phone-like chunks.
function splitContacts(raw: string): { phones: string[]; emails: string[] } {
  const emails = raw.match(EMAIL_RE) || [];
  const noEmail = raw.replace(EMAIL_RE, " ");
  const phones = noEmail
    .split(/[/;,\n]+/)
    .map((p) =>
      p
        .replace(/^\s*(phone|whats ?app|mobile|call|tel|email)\s*[:\-]?/i, "")
        .trim(),
    )
    .filter((p) => (p.replace(/\D/g, "") || "").length >= 6);
  return { phones: uniq(phones), emails: uniq(emails) };
}

// Plain split for the Single-entry form's comma/newline fields.
function splitList(raw: string): string[] {
  return uniq(raw.split(/[\n,;]+/));
}

// Map arbitrary spreadsheet rows → institute drafts. Tolerant of the
// THN sheet's headers (Institute Name / City / State / Contact Number /
// Email) and generic ones (name / phone / email).
function rowsToItems(rows: Record<string, unknown>[]): ItemDraft[] {
  const items: ItemDraft[] = [];
  for (const row of rows) {
    const get = (...keys: string[]) => {
      for (const k of Object.keys(row)) {
        const lk = k.toLowerCase().trim();
        if (keys.some((w) => lk === w || lk.includes(w))) {
          const v = row[k];
          return v == null ? "" : String(v).trim();
        }
      }
      return "";
    };
    const name = get("institute name", "name", "college").replace(/[–—]/g, "-");
    if (!name) continue;
    const contact = get("contact", "phone", "mobile");
    const emailCol = get("email", "e-mail", "mail");
    const { phones, emails: cEmails } = splitContacts(contact);
    items.push({
      name,
      city: get("city") || null,
      state: get("state") || null,
      phones,
      emails: uniq([...(emailCol.match(EMAIL_RE) || []), ...cEmails]),
    });
  }
  return items;
}

// Parse a pasted blob: JSON array first, else treat as CSV/TSV.
function parsePaste(text: string): ItemDraft[] {
  const t = text.trim();
  if (!t) return [];
  if (t.startsWith("[") || t.startsWith("{")) {
    try {
      const j = JSON.parse(t);
      const arr = Array.isArray(j) ? j : [j];
      return rowsToItems(arr as Record<string, unknown>[]);
    } catch {
      /* fall through to CSV */
    }
  }
  const wb = XLSX.read(t, { type: "string" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return rowsToItems(XLSX.utils.sheet_to_json(ws, { defval: "" }));
}

async function parseFile(file: File): Promise<ItemDraft[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".json")) {
    const j = JSON.parse(await file.text());
    return rowsToItems((Array.isArray(j) ? j : [j]) as Record<string, unknown>[]);
  }
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return rowsToItems(XLSX.utils.sheet_to_json(ws, { defval: "" }));
}

function contactSummary(i: Institute): string {
  const parts: string[] = [];
  if (i.phones.length) parts.push(`${i.phones.length} ph`);
  if (i.emails.length) parts.push(`${i.emails.length} em`);
  return parts.join(" · ") || "—";
}

export default function InstitutesPage() {
  const [items, setItems] = useState<Institute[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  // Active directory tab → institutes.category. The list re-fetches and the
  // Add dialog scopes new entries to this category.
  const [category, setCategory] = useState<string>("culinary");
  // All categories present in the directory (from the API) + the two
  // built-ins, so the tabs + Add picklist always offer them and any new
  // category appears automatically. Per Himanshu 2026-06-25.
  const [allCategories, setAllCategories] = useState<string[]>([
    "culinary",
    "engineering",
  ]);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [dialog, setDialog] = useState<null | "add">(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);
    try {
      const body = (await atsFetch(
        `/employer/institutes?category=${category}`,
      )) as {
        data: Institute[];
        categories?: string[];
      };
      setItems(body.data || []);
      setAllCategories(
        Array.from(new Set(["culinary", "engineering", ...(body.categories || [])])),
      );
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : "Could not load institutes");
    } finally {
      setLoading(false);
    }
  }, [category]);

  useEffect(() => {
    void load();
  }, [load]);

  // Patch one row in place — snappier than reloading the whole list
  // after an inline note save.
  const patchItem = (id: string, patch: Partial<Institute>) =>
    setItems((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const states = useMemo(
    () =>
      Array.from(
        new Set(items.map((i) => i.state).filter((s): s is string => !!s)),
      ).sort(),
    [items],
  );

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((i) => {
      if (stateFilter && i.state !== stateFilter) return false;
      if (!needle) return true;
      return (
        i.name.toLowerCase().includes(needle) ||
        (i.city || "").toLowerCase().includes(needle) ||
        (i.state || "").toLowerCase().includes(needle) ||
        i.emails.some((e) => e.toLowerCase().includes(needle)) ||
        i.phones.some((p) => p.toLowerCase().includes(needle))
      );
    });
  }, [items, q, stateFilter]);

  async function remove(i: Institute) {
    if (
      !window.confirm(
        `Delete "${i.name}" from the directory?\nThis removes it for everyone in your company.`,
      )
    )
      return;
    try {
      await atsFetch(`/employer/institutes/${i.id}`, { method: "DELETE" });
      setItems((prev) => prev.filter((x) => x.id !== i.id));
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not delete");
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      {/* Header */}
      <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Institutes
          </h1>
          <span className="text-sm text-slate-500">
            {filtered.length} of {items.length}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setDialog("add")}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500"
        >
          + Add institute
        </button>
      </div>
      <p className="mb-4 max-w-3xl text-sm text-slate-500 dark:text-slate-400">
        Colleges directory. The Add dialog supports a single entry, an
        xlsx/csv/json file upload, or a pasted list.
      </p>

      {/* Category tabs — each maps to institutes.category. Switching tabs
          re-fetches that category and scopes new adds to it. */}
      <div className="mb-5 flex flex-wrap gap-2">
        {allCategories.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setCategory(value)}
            className={
              category === value
                ? "rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm"
                : "rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            }
          >
            {categoryLabel(value)}
          </button>
        ))}
      </div>

      {/* Controls */}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_220px]">
        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500">
            Search
          </label>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Name, city, email, phone…"
            className={inputCls}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500">
            State
          </label>
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className={inputCls}
          >
            <option value="">Any</option>
            {states.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* List */}
      {loading ? (
        <div className="py-16 text-center text-sm text-slate-500">Loading…</div>
      ) : loadErr ? (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 text-sm text-rose-700 dark:text-rose-300">
          {loadErr}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="grid grid-cols-[1fr_auto_auto_28px] gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Name</span>
            <span className="hidden sm:block">Location</span>
            <span>Contacts</span>
            <span />
          </div>

          {filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              {items.length === 0
                ? "No institutes yet — click “Add institute”."
                : "No institutes match your search."}
            </div>
          ) : (
            filtered.map((i) => {
              const open = expandedId === i.id;
              return (
                <div
                  key={i.id}
                  className="border-b border-slate-100 dark:border-slate-800/60 last:border-0"
                >
                  <div className="flex items-center">
                  <button
                    type="button"
                    onClick={() => setExpandedId(open ? null : i.id)}
                    className="grid flex-1 grid-cols-[1fr_auto_auto_28px] items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {i.name}
                    </span>
                    <span className="hidden whitespace-nowrap text-sm text-slate-500 sm:block">
                      {[i.city, i.state].filter(Boolean).join(", ") || "—"}
                    </span>
                    <span className="whitespace-nowrap text-sm text-slate-500">
                      {contactSummary(i)}
                    </span>
                    <span className="text-slate-400">{open ? "▲" : "▼"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(i)}
                    title={`Delete ${i.name}`}
                    aria-label={`Delete ${i.name}`}
                    className="shrink-0 px-3 py-3 text-base text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-900/20 dark:hover:text-rose-400"
                  >
                    &#128465;
                  </button>
                  </div>

                  {open && (
                    <div className="space-y-2 px-4 pb-4 pt-1 text-sm">
                      {i.city || i.state ? (
                        <div className="sm:hidden">
                          <span className="text-slate-400">Location: </span>
                          {[i.city, i.state].filter(Boolean).join(", ")}
                        </div>
                      ) : null}
                      {i.address && (
                        <div>
                          <span className="text-slate-400">Address: </span>
                          <span className="text-slate-700 dark:text-slate-300">
                            {i.address}
                          </span>
                        </div>
                      )}
                      {i.phones.length > 0 && (
                        <div className="flex flex-wrap gap-x-2">
                          <span className="text-slate-400">Phone:</span>
                          {i.phones.map((p, idx) => (
                            <span key={p}>
                              <a
                                href={`tel:${p.replace(/\s+/g, "")}`}
                                className="text-indigo-600 dark:text-indigo-400 hover:underline"
                              >
                                {p}
                              </a>
                              {idx < i.phones.length - 1 ? "," : ""}
                            </span>
                          ))}
                        </div>
                      )}
                      {i.emails.length > 0 && (
                        <div className="flex flex-wrap gap-x-2">
                          <span className="text-slate-400">Email:</span>
                          {i.emails.map((e, idx) => (
                            <span key={e}>
                              <a
                                href={`mailto:${e}`}
                                className="text-indigo-600 dark:text-indigo-400 hover:underline break-all"
                              >
                                {e}
                              </a>
                              {idx < i.emails.length - 1 ? "," : ""}
                            </span>
                          ))}
                        </div>
                      )}
                      <NoteEditor
                        institute={i}
                        onSaved={(c) => patchItem(i.id, { comments: c })}
                      />

                      <div className="flex flex-wrap gap-2 pt-1.5">
                        <EditButton institute={i} onSaved={load} />
                        <button
                          type="button"
                          onClick={() => remove(i)}
                          className="rounded-lg border border-rose-200 dark:border-rose-900 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {dialog === "add" && (
        <AddDialog
          category={category}
          categories={allCategories}
          onClose={() => setDialog(null)}
          onDone={async () => {
            setDialog(null);
            await load();
          }}
        />
      )}

    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none";

/* ---------------- Edit (inline button → modal) ---------------- */

function EditButton({
  institute,
  onSaved,
}: {
  institute: Institute;
  onSaved: () => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
      >
        Edit
      </button>
      {open && (
        <SingleForm
          initial={institute}
          onClose={() => setOpen(false)}
          onDone={async () => {
            setOpen(false);
            await onSaved();
          }}
        />
      )}
    </>
  );
}

/* ---------------- Inline notes (per row) ---------------- */

function NoteEditor({
  institute,
  onSaved,
}: {
  institute: Institute;
  onSaved: (comments: string | null) => void;
}) {
  const [val, setVal] = useState(institute.comments || "");
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const dirty = val.trim() !== (institute.comments || "").trim();

  async function save() {
    setSaving(true);
    try {
      const comments = val.trim() || null;
      await atsFetch(`/employer/institutes/${institute.id}`, {
        method: "PATCH",
        body: JSON.stringify({ comments }),
      });
      onSaved(comments);
      setJustSaved(true);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not save note");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pt-1">
      <div className="mb-1 text-xs font-medium text-slate-400">Notes</div>
      <textarea
        value={val}
        onChange={(e) => {
          setVal(e.target.value);
          setJustSaved(false);
        }}
        rows={2}
        placeholder="Add a note — placement contact, visit notes, response status…"
        className={inputCls}
      />
      <div className="mt-1.5 flex items-center justify-end gap-2">
        {justSaved && !dirty && (
          <span className="text-xs text-emerald-600 dark:text-emerald-400">
            Saved ✓
          </span>
        )}
        <button
          type="button"
          disabled={!dirty || saving}
          onClick={save}
          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {saving ? "Saving…" : "Save note"}
        </button>
      </div>
    </div>
  );
}

/* ---------------- Single add / edit form ---------------- */

const CATEGORY_LABELS: Record<string, string> = {
  culinary: "Culinary Colleges",
  engineering: "Engineering Colleges",
};
function categoryLabel(c: string): string {
  return CATEGORY_LABELS[c] || c.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function SingleForm({
  initial,
  category,
  categories,
  onClose,
  onDone,
  onSwitchToBulk,
}: {
  initial?: Institute;
  category?: string;
  categories?: string[];
  onClose: () => void;
  onDone: () => Promise<void> | void;
  onSwitchToBulk?: () => void;
}) {
  const [name, setName] = useState(initial?.name || "");
  const [city, setCity] = useState(initial?.city || "");
  const [stateV, setStateV] = useState(initial?.state || "");
  const [address, setAddress] = useState(initial?.address || "");
  const [phones, setPhones] = useState((initial?.phones || []).join(", "));
  const [emails, setEmails] = useState((initial?.emails || []).join(", "));
  const [comments, setComments] = useState(initial?.comments || "");
  const NEW_CATEGORY = "__new__";
  const [cat, setCat] = useState<string>(category || "culinary");
  const [newCat, setNewCat] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    if (!name.trim()) {
      setErr("Name is required.");
      return;
    }
    if (cat === NEW_CATEGORY && !newCat.trim()) {
      setErr("Enter a name for the new category.");
      return;
    }
    setSaving(true);
    setErr(null);
    const payload = {
      name: name.trim(),
      city: city.trim() || null,
      state: stateV.trim() || null,
      address: address.trim() || null,
      phones: splitList(phones),
      emails: splitList(emails),
      comments: comments.trim() || null,
      // Category from the picker (or the new one being created).
      category: cat === NEW_CATEGORY ? newCat.trim().toLowerCase() : cat,
    };
    try {
      if (initial) {
        await atsFetch(`/employer/institutes/${initial.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await atsFetch("/employer/institutes", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      await onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={() => !saving && onClose()}>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          {initial ? "Edit institute" : "Add institute"}
        </h2>
        {onSwitchToBulk && (
          <button
            type="button"
            onClick={onSwitchToBulk}
            className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            Bulk import (file / paste) →
          </button>
        )}
      </div>
      <div className="space-y-3">
        <Field label="Name *">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputCls}
            placeholder="e.g. IHM Pusa"
            autoFocus
          />
        </Field>
        <Field label="Category">
          <select
            value={cat}
            onChange={(e) => setCat(e.target.value)}
            className={inputCls}
          >
            {(categories && categories.length
              ? categories
              : ["culinary", "engineering"]
            ).map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
            <option value={NEW_CATEGORY}>+ New category&#8230;</option>
          </select>
          {cat === NEW_CATEGORY && (
            <input
              value={newCat}
              onChange={(e) => setNewCat(e.target.value)}
              className={`${inputCls} mt-2`}
              placeholder="New category, e.g. Management Colleges"
              autoFocus
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="City">
            <input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="State">
            <input
              value={stateV}
              onChange={(e) => setStateV(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>
        <Field label="Address">
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="Phones (comma separated)">
          <input
            value={phones}
            onChange={(e) => setPhones(e.target.value)}
            className={inputCls}
            placeholder="9810000000, 011-2345678"
          />
        </Field>
        <Field label="Emails (comma separated)">
          <input
            value={emails}
            onChange={(e) => setEmails(e.target.value)}
            className={inputCls}
            placeholder="placement@college.edu"
          />
        </Field>
        <Field label="Notes">
          <textarea
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            rows={2}
            className={inputCls}
          />
        </Field>
      </div>
      {err && (
        <div className="mt-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          className="rounded-lg px-3.5 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={save}
          className="rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          {saving ? "Saving…" : initial ? "Save changes" : "Add"}
        </button>
      </div>
    </Modal>
  );
}

/* ---------------- Add dialog (single | bulk) ---------------- */

function AddDialog({
  category,
  categories,
  onClose,
  onDone,
}: {
  category: string;
  categories: string[];
  onClose: () => void;
  onDone: () => Promise<void> | void;
}) {
  const [mode, setMode] = useState<"single" | "bulk">("single");

  if (mode === "single") {
    return (
      <SingleForm
        category={category}
        categories={categories}
        onClose={onClose}
        onDone={onDone}
        onSwitchToBulk={() => setMode("bulk")}
      />
    );
  }
  return (
    <BulkImport
      category={category}
      onClose={onClose}
      onDone={onDone}
      switchMode={() => setMode("single")}
    />
  );
}

function BulkImport({
  category,
  onClose,
  onDone,
  switchMode,
}: {
  category: string;
  onClose: () => void;
  onDone: () => Promise<void> | void;
  switchMode: () => void;
}) {
  const [paste, setPaste] = useState("");
  const [drafts, setDrafts] = useState<ItemDraft[]>([]);
  const [parseErr, setParseErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ inserted: number; merged: number } | null>(
    null,
  );

  function handleParsed(items: ItemDraft[]) {
    setParseErr(items.length ? null : "No rows with a name found.");
    setDrafts(items);
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      handleParsed(await parseFile(f));
    } catch (err) {
      setParseErr(err instanceof Error ? err.message : "Could not read file");
      setDrafts([]);
    }
  }

  function onParsePaste() {
    try {
      handleParsed(parsePaste(paste));
    } catch (err) {
      setParseErr(err instanceof Error ? err.message : "Could not parse text");
      setDrafts([]);
    }
  }

  async function doImport() {
    if (!drafts.length) return;
    setBusy(true);
    setParseErr(null);
    try {
      const res = (await atsFetch("/employer/institutes/import", {
        method: "POST",
        body: JSON.stringify({
          items: drafts.map((d) => ({ ...d, category })),
        }),
      })) as { inserted: number; merged: number; errors: unknown[] };
      setResult({ inserted: res.inserted, merged: res.merged });
    } catch (e) {
      setParseErr(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={() => !busy && onClose()}>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Bulk import institutes
        </h2>
        <button
          type="button"
          onClick={switchMode}
          className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ← Single entry
        </button>
      </div>

      {result ? (
        <div className="space-y-4">
          <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 p-4 text-sm text-emerald-800 dark:text-emerald-300">
            Imported successfully — <b>{result.inserted}</b> added,{" "}
            <b>{result.merged}</b> merged into existing rows.
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => onDone()}
              className="rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Upload a file (.xlsx, .xls, .csv, .json)
            </label>
            <input
              type="file"
              accept=".xlsx,.xls,.csv,.json"
              onChange={onFile}
              className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 dark:file:bg-slate-800 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-700 dark:file:text-slate-200"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Columns detected automatically: Institute Name, City, State,
              Contact Number, Email.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
            or paste
            <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
          </div>

          <div>
            <textarea
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              rows={5}
              placeholder={"Name, City, State, Phone, Email\nIHM Pusa, Delhi, Delhi, 8800807353, principal@ihmpusa.net"}
              className={inputCls}
            />
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={onParsePaste}
                disabled={!paste.trim()}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Parse pasted list
              </button>
            </div>
          </div>

          {parseErr && (
            <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
              {parseErr}
            </div>
          )}

          {drafts.length > 0 && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800">
              <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-500">
                {drafts.length} institute{drafts.length > 1 ? "s" : ""} ready to
                import (duplicates merge automatically)
              </div>
              <div className="max-h-44 overflow-y-auto text-sm">
                {drafts.slice(0, 50).map((d, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800/60 px-3 py-1.5 last:border-0"
                  >
                    <span className="truncate text-slate-700 dark:text-slate-200">
                      {d.name}
                    </span>
                    <span className="whitespace-nowrap text-xs text-slate-400">
                      {[d.city, d.state].filter(Boolean).join(", ")}
                    </span>
                  </div>
                ))}
                {drafts.length > 50 && (
                  <div className="px-3 py-1.5 text-xs text-slate-400">
                    …and {drafts.length - 50} more
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded-lg px-3.5 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || !drafts.length}
              onClick={doImport}
              className="rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {busy ? "Importing…" : `Import ${drafts.length || ""}`}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ---------------- shared bits ---------------- */

function Modal({
  children,
  onClose,
}: {
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
        {label}
      </span>
      {children}
    </label>
  );
}
