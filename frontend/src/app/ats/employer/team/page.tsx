"use client";

import { useCallback, useEffect, useState } from "react";
import { getAtsToken } from "@/lib/api";

/**
 * Employer → Team Members. Mirrors THN India's /employer/team.
 * Invite by phone + role, list members, and a static role-permissions
 * matrix (Owner / Admin / Viewer). Backend:
 * ThnWeb.Employer.MemberController (/api/ats/employer/members) +
 * Thn.Companies permissions. Invite/role/remove are gated on the
 * manage_team permission (owner only) — controls hidden otherwise.
 */

type Member = {
  id: string;
  membership_role: string;
  inserted_at: string;
  user: { id: string; name: string | null; phone: string | null } | null;
};

const ROLE_OPTS = [
  { value: "admin", label: "Admin" },
  { value: "viewer", label: "Viewer" },
];

// Static permission matrix — mirrors Thn.Companies @permissions.
const PERM_ROWS: { label: string; perm: string }[] = [
  { label: "Edit Company Profile", perm: "edit_profile" },
  { label: "Manage Team Members", perm: "manage_team" },
  { label: "Create / Edit / Delete Jobs", perm: "manage_jobs" },
  { label: "View Applicants", perm: "view_applicants" },
  { label: "Manage Pipeline (Shortlist / Accept / Reject)", perm: "manage_pipeline" },
  { label: "Message Candidates on WhatsApp", perm: "wa_candidates" },
  { label: "Manage WhatsApp Templates", perm: "manage_templates" },
];
const ROLE_PERMS: Record<string, string[]> = {
  owner: [
    "edit_profile",
    "manage_team",
    "manage_jobs",
    "view_applicants",
    "manage_pipeline",
    "wa_candidates",
    "manage_templates",
  ],
  admin: [
    "edit_profile",
    "manage_jobs",
    "view_applicants",
    "manage_pipeline",
    "wa_candidates",
    "manage_templates",
  ],
  viewer: ["view_applicants", "wa_candidates"],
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

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function TeamPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const [phone, setPhone] = useState("");
  const [role, setRole] = useState("admin");
  const [inviting, setInviting] = useState(false);
  const [inviteErr, setInviteErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const body = (await atsFetch("/employer/members")) as {
        data: Member[];
        permissions: string[];
      };
      setMembers(body.data || []);
      setCanManage((body.permissions || []).includes("manage_team"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load team");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function invite() {
    if (!phone.trim()) {
      setInviteErr("Enter a mobile number.");
      return;
    }
    setInviting(true);
    setInviteErr(null);
    try {
      await atsFetch("/employer/members", {
        method: "POST",
        body: JSON.stringify({ phone: phone.trim(), membership_role: role }),
      });
      setPhone("");
      await load();
    } catch (e) {
      setInviteErr(e instanceof Error ? e.message : "Could not invite");
    } finally {
      setInviting(false);
    }
  }

  async function changeRole(m: Member, newRole: string) {
    try {
      await atsFetch(`/employer/members/${m.id}`, {
        method: "PUT",
        body: JSON.stringify({ membership_role: newRole }),
      });
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not update role");
    }
  }

  async function remove(m: Member) {
    if (!window.confirm(`Remove ${m.user?.name || "this member"} from the team?`)) return;
    try {
      await atsFetch(`/employer/members/${m.id}`, { method: "DELETE" });
      setMembers((prev) => prev.filter((x) => x.id !== m.id));
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not remove");
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="mb-5 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
        Team Members
      </h1>

      {err ? (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 text-sm text-rose-700 dark:text-rose-300">
          {err}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Invite */}
          {canManage && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <h2 className="mb-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                Invite Team Member
              </h2>
              <div className="flex flex-wrap items-start gap-2">
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 10-digit mobile number"
                  className={`${inputCls} min-w-[220px] flex-1`}
                />
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-700 dark:text-slate-200 focus:border-indigo-500 focus:outline-none"
                >
                  {ROLE_OPTS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={inviting}
                  onClick={invite}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {inviting ? "Inviting…" : "Invite"}
                </button>
              </div>
              {inviteErr ? (
                <p className="mt-2 text-sm text-rose-600 dark:text-rose-400">{inviteErr}</p>
              ) : (
                <p className="mt-2 text-sm text-slate-500">
                  If they don&apos;t have an account, one will be created. They can
                  log in with OTP.
                </p>
              )}
            </div>
          )}

          {/* Members */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h2 className="mb-3 text-base font-semibold text-slate-900 dark:text-slate-100">
              Members{loading ? "" : ` (${members.length})`}
            </h2>
            {loading ? (
              <div className="py-8 text-center text-sm text-slate-500">Loading…</div>
            ) : members.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-400">No members.</div>
            ) : (
              <div className="space-y-3">
                {members.map((m) => {
                  const isOwner = m.membership_role === "owner";
                  return (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800/60 pb-3 last:border-0 last:pb-0"
                    >
                      <div>
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {m.user?.name || "—"}
                        </div>
                        <div className="text-xs text-slate-500">
                          {m.user?.phone || "—"} · Joined {fmtDate(m.inserted_at)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {isOwner ? (
                          <span className="rounded-full bg-emerald-100 dark:bg-emerald-950/50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                            Owner
                          </span>
                        ) : canManage ? (
                          <>
                            <select
                              value={m.membership_role}
                              onChange={(e) => changeRole(m, e.target.value)}
                              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-700 dark:text-slate-200 focus:border-indigo-500 focus:outline-none"
                            >
                              {ROLE_OPTS.map((r) => (
                                <option key={r.value} value={r.value}>
                                  {r.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => remove(m)}
                              className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline"
                            >
                              Remove
                            </button>
                          </>
                        ) : (
                          <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs font-medium capitalize text-slate-600 dark:text-slate-300">
                            {m.membership_role}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Role permissions matrix */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h2 className="mb-3 text-base font-semibold text-slate-900 dark:text-slate-100">
              Role Permissions
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-700 text-left text-xs uppercase tracking-wider text-slate-500">
                    <th className="pb-2 pr-3 font-semibold">Permission</th>
                    <th className="pb-2 px-3 text-center font-semibold">Owner</th>
                    <th className="pb-2 px-3 text-center font-semibold">Admin</th>
                    <th className="pb-2 px-3 text-center font-semibold">Viewer</th>
                  </tr>
                </thead>
                <tbody>
                  {PERM_ROWS.map((row) => (
                    <tr
                      key={row.perm}
                      className="border-b border-slate-100 dark:border-slate-800/60 last:border-0"
                    >
                      <td className="py-2.5 pr-3 text-slate-700 dark:text-slate-200">
                        {row.label}
                      </td>
                      {(["owner", "admin", "viewer"] as const).map((r) => (
                        <td key={r} className="py-2.5 px-3 text-center">
                          {ROLE_PERMS[r].includes(row.perm) ? (
                            <span className="text-emerald-600 dark:text-emerald-400">✓</span>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">—</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
