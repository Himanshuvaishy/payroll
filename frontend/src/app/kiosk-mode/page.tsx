"use client";

/**
 * /kiosk-mode — full-screen team-checkin terminal for a kiosk-mode user.
 *
 * Flow:
 *   1. Owner creates a dedicated phone user with `kiosk_mode = true`
 *      (e.g. name "Kitchen Phone", phone +91-7355059591).
 *   2. The device receives OTP on that phone, logs in via the normal
 *      /login screen.
 *   3. (app)/layout.tsx detects me.user.kiosk_mode and redirects here.
 *   4. This page renders the employee grid as the WHOLE app — no
 *      sidebar, no admin nav, no dashboard. Just attendance.
 *   5. Each employee taps their face → selfie → GPS → check in / out.
 *   6. Returns to the grid for the next employee.
 *
 * Lives OUTSIDE the (app) auth-layout group so it inherits no admin
 * shell. Auth is still required — the page checks me.user.kiosk_mode
 * itself and bounces non-kiosk users to /dashboard.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, clearToken, getToken } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { checkInGreeting, checkOutGreeting } from "@/lib/greeting";
import { useDialog } from "@/components/ui/dialog";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:4100/api/v1";

// Mirror the per-user app's late-reason chips so the kiosk feels
// identical to checking in from your own phone. Listed in the same
// order as /attendance/check-capture.tsx — "forgot to mark" is first
// because the kitchen manager said it's the most common case
// (2026-05-26): on-time arrival but tapped 15-30 min late.
const REASON_CHIPS = [
  "Came on time, forgot to mark attendance",
  "Traffic / vehicle issue",
  "Public transport delay",
  "Family emergency",
  "Health / unwell",
  "Other",
];

type Employee = {
  id: number;
  employee_code: string;
  user: { id: number; name: string | null; avatar_url: string | null } | null;
  shift: string | null;
  status: string;
};

// Today's attendance status for one employee, pulled from
// /api/v1/admin/attendance/roll-call. Drives the smart Check-In /
// Check-Out button selection so the kiosk never asks the wrong
// question. Cross-device safe: works whether the employee tapped
// in via their own phone OR a different kiosk earlier today.
type TodayStatus = {
  employee_id: number;
  check_in_at: string | null;
  check_out_at: string | null;
  // "approved" | "pending" | "half_day" | "absent" | nil
  status: string | null;
  // "log" | "leave" | "none" — WHO produced the status. status="absent"
  // with source="leave" means an APPROVED LEAVE day, not a no-show.
  // Leave-trumps-absent must hold on the kiosk too (Divya 2026-06-11
  // showed MARKED ABSENT while on approved leave).
  source?: string | null;
};

type Step =
  | { kind: "roster" }
  | { kind: "picked"; emp: Employee }
  | { kind: "capture"; emp: Employee; mode: "in" | "out" }
  | { kind: "submitting"; emp: Employee; mode: "in" | "out" }
  | { kind: "success"; emp: Employee; mode: "in" | "out"; time: string }
  | { kind: "error"; message: string; back: Step };

export default function KioskModePage() {
  const router = useRouter();
  const { me, loading, logout } = useAuth();
  const { confirm } = useDialog();

  const [employees, setEmployees] = useState<Employee[]>([]);
  // employee_id → today's status (check-in time, check-out time, etc.)
  // Loaded from /admin/attendance/roll-call alongside the roster.
  const [statuses, setStatuses] = useState<Record<number, TodayStatus>>({});
  const [listLoading, setListLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const [step, setStep] = useState<Step>({ kind: "roster" });

  // Route guards
  useEffect(() => {
    if (loading) return;
    if (!me) {
      router.replace("/login");
      return;
    }
    if (!me.user?.kiosk_mode) {
      // Normal user opened /kiosk-mode by accident → bounce home
      router.replace("/dashboard");
    }
  }, [loading, me, router]);

  // Load roster every time we land on the roster view (initial load
  // + after each successful check-in/out + after errors). This way a
  // new employee added by the owner in /admin/employees appears on
  // the kiosk within seconds of the next employee tapping their name
  // — no manual refresh needed.
  useEffect(() => {
    if (!me?.user?.kiosk_mode) return;
    if (step.kind !== "roster") return;
    void loadRoster();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.kind, me?.user?.kiosk_mode]);

  // Background poll: while the kiosk is idle on the roster screen,
  // refresh every 2 minutes so a fresh employee shows up even if
  // nobody's tapping. Pauses when the user is mid-check-in (i.e. when
  // step.kind != "roster") so we don't reload behind their back.
  useEffect(() => {
    if (!me?.user?.kiosk_mode) return;
    if (step.kind !== "roster") return;
    const id = window.setInterval(() => {
      // Use a "soft" reload — keep showing the existing list while
      // we fetch, so the grid doesn't blank out every 2 minutes.
      void loadRoster(true);
    }, 2 * 60 * 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.kind, me?.user?.kiosk_mode]);

  // `soft=true` keeps the existing list visible while refreshing — used
  // by the every-2-minute background poll so the grid doesn't blank
  // out if a fresh fetch is in flight. Hard reload (soft=false) shows
  // the "Loading…" placeholder on first load + manual refresh.
  //
  // ALSO refetches today's roll-call (per-employee check-in status)
  // so the picker can show only the right button — never a "Check In"
  // when the employee is already checked in via their own phone, and
  // never a "Check Out" when they haven't checked in at all. Both
  // calls run in parallel; failure of one doesn't block the other.
  async function loadRoster(soft: boolean = false) {
    if (!soft) setListLoading(true);
    try {
      const [rosterRes, rollCallRes] = await Promise.allSettled([
        api<{ data: Employee[] }>("/employees"),
        api<{
          data: {
            entries: Array<{
              employee_id: number;
              check_in_at: string | null;
              check_out_at: string | null;
              status: string | null;
              source: string | null;
            }>;
          };
        }>("/admin/attendance/roll-call"),
      ]);

      if (rosterRes.status === "fulfilled") {
        const active = rosterRes.value.data.filter(
          (e) => (e.status ?? "active") === "active",
        );
        setEmployees(active);
      } else if (!soft) {
        throw rosterRes.reason;
      }

      if (rollCallRes.status === "fulfilled") {
        const map: Record<number, TodayStatus> = {};
        for (const entry of rollCallRes.value.data.entries) {
          map[entry.employee_id] = {
            employee_id: entry.employee_id,
            check_in_at: entry.check_in_at,
            check_out_at: entry.check_out_at,
            status: entry.status,
            source: entry.source,
          };
        }
        setStatuses(map);
      }
      // If roll-call fails, fall back to the old "both buttons" UX —
      // not ideal but never blocks a check-in.
    } catch (e) {
      if (!soft) {
        setStep({
          kind: "error",
          message: e instanceof Error ? e.message : "Could not load roster",
          back: { kind: "roster" },
        });
      }
      // On soft refresh, swallow errors silently — we'll try again
      // in 2 minutes. No point interrupting an idle kiosk display.
    } finally {
      if (!soft) setListLoading(false);
    }
  }

  async function signOut() {
    if (
      !(await confirm({
        title: "Sign this kiosk out?",
        body: "You'll need to log in again with the device's phone number + OTP.",
        confirmLabel: "Sign out",
      }))
    )
      return;
    try {
      await logout();
    } catch {
      /* fall through to clear-only */
    }
    clearToken();
    router.replace("/login");
  }

  if (loading || !me || !me.user?.kiosk_mode) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-400 flex items-center justify-center">
        Loading…
      </div>
    );
  }

  const filtered = employees.filter((e) => {
    if (!filter.trim()) return true;
    const q = filter.toLowerCase();
    return (
      e.employee_code.toLowerCase().includes(q) ||
      (e.user?.name || "").toLowerCase().includes(q)
    );
  });

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {step.kind === "roster" && (
        <div className="max-w-5xl mx-auto p-4 sm:p-6">
          <header className="mb-4 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-xl font-bold truncate">
                📱 {me.user.name || "Team Phone"}
              </h1>
              <p className="text-xs text-slate-400">
                {me.company.name} · Tap your name to mark attendance · {employees.length} active
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => loadRoster()}
                disabled={listLoading}
                className="text-xs text-slate-300 hover:text-white border border-slate-700 px-3 py-1.5 rounded-lg whitespace-nowrap disabled:opacity-50"
                title="Reload employee list — pulls in anyone the owner just added"
              >
                {listLoading ? "↻ …" : "↻ Refresh"}
              </button>
              <button
                onClick={signOut}
                className="text-xs text-slate-400 hover:text-slate-200 border border-slate-700 px-3 py-1.5 rounded-lg whitespace-nowrap"
              >
                Sign out
              </button>
            </div>
          </header>

          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search by name or employee code…"
            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm mb-4 placeholder-slate-500"
          />

          {listLoading ? (
            <div className="text-sm text-slate-400 py-8 text-center">
              Loading employees…
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center text-sm text-slate-400 py-8">
              No employees match &quot;{filter}&quot;.
            </div>
          ) : (
            // When the user is actively searching, drop the morning/evening
            // section headers and just render a flat grid of matches — less
            // visual noise when the team-leader knows the name they want.
            // When the search box is empty, split into ☀️ MORNING and 🌙
            // EVENING sections so each shift's roster is a single visual
            // chunk to scan. Defensive "Other" bucket catches stray shift
            // codes if the backend ever loosens the kiosk-only filter.
            filter.trim() ? (
              <KioskGrid emps={filtered} statuses={statuses} onPick={(emp) => setStep({ kind: "picked", emp })} />
            ) : (
              <div className="space-y-5">
                {(() => {
                  const morning = filtered.filter((e) => e.shift === "morning");
                  const evening = filtered.filter((e) => e.shift === "evening");
                  const other = filtered.filter(
                    (e) => e.shift !== "morning" && e.shift !== "evening",
                  );
                  return (
                    <>
                      {morning.length > 0 && (
                        <KioskSection
                          emoji="☀️"
                          label="MORNING TEAM"
                          tone="amber"
                          emps={morning}
                          statuses={statuses}
                          onPick={(emp) => setStep({ kind: "picked", emp })}
                        />
                      )}
                      {evening.length > 0 && (
                        <KioskSection
                          emoji="🌙"
                          label="EVENING TEAM"
                          tone="indigo"
                          emps={evening}
                          statuses={statuses}
                          onPick={(emp) => setStep({ kind: "picked", emp })}
                        />
                      )}
                      {other.length > 0 && (
                        <KioskSection
                          emoji="🔹"
                          label="OTHER"
                          tone="slate"
                          emps={other}
                          statuses={statuses}
                          onPick={(emp) => setStep({ kind: "picked", emp })}
                        />
                      )}
                    </>
                  );
                })()}
              </div>
            )
          )}
        </div>
      )}

      {step.kind === "picked" && (
        <PickedView
          emp={step.emp}
          status={statuses[step.emp.id]}
          onCheckIn={() => setStep({ kind: "capture", emp: step.emp, mode: "in" })}
          onCheckOut={() => setStep({ kind: "capture", emp: step.emp, mode: "out" })}
          onBack={() => setStep({ kind: "roster" })}
        />
      )}

      {step.kind === "capture" && (
        <CaptureView
          emp={step.emp}
          mode={step.mode}
          onSuccess={(time) =>
            setStep({ kind: "success", emp: step.emp, mode: step.mode, time })
          }
          onError={(message) =>
            setStep({
              kind: "error",
              message,
              back: { kind: "picked", emp: step.emp },
            })
          }
          onBack={() => setStep({ kind: "picked", emp: step.emp })}
        />
      )}

      {step.kind === "submitting" && (
        <FullScreen>
          <div className="text-center">
            <div className="inline-block animate-spin rounded-full border-4 border-indigo-500 border-t-transparent w-16 h-16 mb-4" />
            <p className="text-lg">Marking attendance…</p>
          </div>
        </FullScreen>
      )}

      {step.kind === "success" && (
        <SuccessView
          emp={step.emp}
          mode={step.mode}
          time={step.time}
          onContinue={() => setStep({ kind: "roster" })}
        />
      )}

      {step.kind === "error" && (
        <ErrorView message={step.message} onBack={() => setStep(step.back)} />
      )}
    </div>
  );
}

// ============================================================================
// SUB-VIEWS
// ============================================================================

function PickedView({
  emp,
  status,
  onCheckIn,
  onCheckOut,
  onBack,
}: {
  emp: Employee;
  status: TodayStatus | undefined;
  onCheckIn: () => void;
  onCheckOut: () => void;
  onBack: () => void;
}) {
  const state = derivedState(status);

  return (
    <FullScreen>
      <div className="w-full max-w-sm text-center">
        <Avatar emp={emp} size="xl" />
        <h2 className="mt-4 text-2xl font-bold">
          {emp.user?.name || emp.employee_code}
        </h2>
        <p className="mt-1 text-xs uppercase tracking-wider text-slate-500">
          {emp.employee_code} · {emp.shift || "—"}
        </p>

        {/* Today's check-in summary — shown above the action buttons so
            the employee knows what the system already has on file.
            Works the same whether they tapped in via their own phone,
            another kiosk, or this kiosk earlier. */}
        {state !== "fresh" && (
          <div className="mt-4 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-300">
            {state === "checked_in" && status?.check_in_at && (
              <>✓ Checked in at <span className="font-semibold text-emerald-300">{formatTime(status.check_in_at)}</span></>
            )}
            {state === "completed" && status?.check_in_at && status?.check_out_at && (
              <>✓ Worked {formatTime(status.check_in_at)} → {formatTime(status.check_out_at)}</>
            )}
            {state === "absent" && <>❌ Marked absent for today</>}
            {state === "on_leave" && <>🌴 On approved leave today</>}
          </div>
        )}

        <div className="mt-6 space-y-3">
          {state === "fresh" && (
            <button
              onClick={onCheckIn}
              className="w-full rounded-xl bg-emerald-500 px-4 py-4 text-base font-semibold text-white hover:bg-emerald-400 active:scale-95 transition"
            >
              ✓ Check In
            </button>
          )}
          {state === "checked_in" && (
            <button
              onClick={onCheckOut}
              className="w-full rounded-xl bg-rose-500 px-4 py-4 text-base font-semibold text-white hover:bg-rose-400 active:scale-95 transition"
            >
              ✕ Check Out
            </button>
          )}
          {state === "completed" && (
            <div className="rounded-xl bg-slate-800 border border-slate-700 px-4 py-4 text-sm text-slate-300">
              ✓ Already completed today. See you tomorrow!
            </div>
          )}
          {state === "on_leave" && (
            // Approved leave — there is nothing to do at the kiosk.
            // Deliberately NO override button here: leave-trumps-absent
            // means this mark is the OWNER'S decision, not a mistake to
            // self-heal. If the employee genuinely reports to work on a
            // leave day, the admin cancels the leave from the dashboard
            // first. Divya 2026-06-11.
            <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/40 px-4 py-4 text-sm text-indigo-200">
              🌴 On approved leave today — no check-in needed. Enjoy the
              day off!
            </div>
          )}
          {state === "absent" && (
            <>
              {/* Admin's daily-attendance mark sometimes lands by mistake
                  (e.g. shift was changed morning → evening and the
                  morning grid still showed the old shift). The
                  backend's Attendance.check_in/2 detects the synthetic
                  09:30 IST stamp and silently drops the absent row +
                  matching admin leave_request before recording the
                  real check-in — so a kiosk tap is the recovery path
                  Shashank actually uses (no admin dashboard edit
                  required). The note below explains what's about to
                  happen. */}
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/40 px-4 py-3 text-xs text-rose-200 text-left">
                <div className="font-semibold mb-1">Admin marked this employee absent today.</div>
                If that was a mistake, tap "Override → Check In" below — admin's mark clears
                automatically and the real check-in is recorded.
              </div>
              <button
                onClick={onCheckIn}
                className="w-full rounded-xl bg-indigo-500 px-4 py-4 text-base font-semibold text-white hover:bg-indigo-400 active:scale-95 transition"
              >
                ↻ Override → Check In
              </button>
            </>
          )}
          <button
            onClick={onBack}
            className="w-full text-sm text-slate-400 hover:text-slate-200 py-2"
          >
            ← Not me, go back
          </button>
        </div>
      </div>
    </FullScreen>
  );
}

function CaptureView({
  emp,
  mode,
  onSuccess,
  onError,
  onBack,
}: {
  emp: Employee;
  mode: "in" | "out";
  onSuccess: (time: string) => void;
  onError: (msg: string) => void;
  onBack: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [location, setLocation] = useState<GeolocationCoordinates | null>(null);
  const [locating, setLocating] = useState(true);
  const [locError, setLocError] = useState<string | null>(null);
  const [camError, setCamError] = useState<string | null>(null);
  // Late-reason flow — when the backend returns "needs_reason" on a
  // late check-in (past the shift cutoff), we keep the selfie + GPS
  // already captured and ask the employee to pick a reason chip
  // (and optionally add a note), then resubmit with the combined
  // text in `late_reason`. Mirrors check-capture.tsx exactly so the
  // kiosk feels identical to the per-user app.
  const [needsReason, setNeedsReason] = useState(false);
  const [reasonChip, setReasonChip] = useState<string | null>(null);
  const [reasonNote, setReasonNote] = useState("");
  const [submitInflight, setSubmitInflight] = useState(false);

  // Combined `late_reason` sent to the backend. If the employee picked
  // a chip + added a note, we ship both: "Traffic / vehicle issue — bus
  // broke down near Andheri". For "Other" the note IS the reason.
  function composedReason(): string {
    if (!reasonChip) return "";
    if (reasonChip === "Other") return reasonNote.trim();
    const note = reasonNote.trim();
    return note ? `${reasonChip} — ${note}` : reasonChip;
  }

  useEffect(() => {
    let stream: MediaStream | null = null;

    async function startCamera() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 720 } },
          audio: false,
        });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (e) {
        setCamError(
          e instanceof Error
            ? e.message
            : "Could not access camera. Please grant camera permission.",
        );
      }
    }

    function startGps() {
      if (!navigator.geolocation) {
        setLocError("This device does not support GPS.");
        setLocating(false);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setLocation(pos.coords);
          setLocating(false);
        },
        (err) => {
          setLocError(err.message || "Could not get location.");
          setLocating(false);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
      );
    }

    void startCamera();
    startGps();

    return () => {
      stream?.getTracks().forEach((t) => t.stop());
      if (photoUrl) URL.revokeObjectURL(photoUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function capture() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const w = video.videoWidth || 720;
    const h = video.videoHeight || 720;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    canvas.toBlob(
      (blob) => {
        if (blob) {
          if (photoUrl) URL.revokeObjectURL(photoUrl);
          setPhotoBlob(blob);
          setPhotoUrl(URL.createObjectURL(blob));
        }
      },
      "image/jpeg",
      0.85,
    );
  }

  function retake() {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    setPhotoBlob(null);
    setPhotoUrl(null);
  }

  async function submit(includeReason: boolean = false) {
    if (!photoBlob || !location) return;
    const reasonForSubmit = includeReason ? composedReason() : "";
    if (includeReason && !reasonForSubmit) {
      // Don't fire the network call yet — keep the user on the reason
      // input. Visual nudge only; the submit button is also disabled.
      return;
    }

    // Show inline "Submitting…" via submitInflight; we DON'T call
    // onSubmitting() here because that unmounts CaptureView, which
    // would lose the needsReason state we may need to flip if the
    // backend asks for a late reason. The parent's "submitting" step
    // is only used after we know the submit succeeded (then we go
    // straight to "success" via onSuccess anyway).
    setSubmitInflight(true);

    try {
      const form = new FormData();
      form.set("employee_id", String(emp.id));
      form.set("latitude", String(location.latitude));
      form.set("longitude", String(location.longitude));
      if (location.accuracy != null) form.set("accuracy", String(location.accuracy));
      form.set("selfie", photoBlob, `selfie-${emp.id}.jpg`);
      if (includeReason && reasonForSubmit) {
        form.set("late_reason", reasonForSubmit);
      }

      const url = `${API_BASE}/admin/attendance/check-${mode === "in" ? "in" : "out"}`;
      const token = getToken();
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const r = await fetch(url, { method: "POST", headers, body: form });
      if (!r.ok) {
        const text = await r.text();
        let msg = `HTTP ${r.status}`;
        let errKey = "";
        try {
          const parsed = JSON.parse(text);
          msg = parsed.message || parsed.error || text;
          errKey = (parsed.error || "").toString().toLowerCase();
        } catch {
          msg = text || msg;
        }

        // Late check-in past the shift's window — backend wants a
        // reason before it'll accept. Stay on this screen, show the
        // reason input. Don't transition to the error screen.
        if (errKey === "needs_reason" && !includeReason) {
          setNeedsReason(true);
          setSubmitInflight(false);
          return;
        }

        setSubmitInflight(false);
        onError(prettyError(msg, r.status));
        return;
      }
      const data = await r.json();
      const log = data.data;
      const ts = mode === "in" ? log?.check_in_at : log?.check_out_at;
      onSuccess(formatTime(ts));
    } catch (e) {
      setSubmitInflight(false);
      onError(e instanceof Error ? e.message : "Could not submit. Check internet connection.");
    }
  }

  const ready = photoBlob && location && !camError && !locError;

  return (
    <div className="min-h-screen p-4 flex flex-col max-w-md mx-auto">
      <header className="flex items-center justify-between mb-3">
        <button
          onClick={onBack}
          className="text-sm text-slate-400 hover:text-slate-200"
        >
          ← Back
        </button>
        <div className="text-xs text-slate-400">
          {firstName(emp.user?.name) || emp.employee_code} ·{" "}
          {mode === "in" ? "Check in" : "Check out"}
        </div>
      </header>

      <div className="relative w-full aspect-square overflow-hidden rounded-3xl bg-slate-900 border-2 border-slate-700">
        {photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl} alt="selfie preview" className="w-full h-full object-cover" />
        ) : (
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
            style={{ transform: "scaleX(-1)" }}
          />
        )}
        <canvas ref={canvasRef} className="hidden" />
        {camError && (
          <div className="absolute inset-0 flex items-center justify-center bg-rose-950/80 px-4 text-center text-sm text-rose-200">
            📷 {camError}
          </div>
        )}
      </div>

      <div className="mt-3">
        {locating ? (
          <p className="text-xs text-slate-400 text-center">📍 Getting location…</p>
        ) : locError ? (
          <p className="text-xs text-rose-400 text-center">📍 {locError}</p>
        ) : (
          <p className="text-xs text-emerald-400 text-center">
            📍 Location captured ({location?.accuracy?.toFixed(0)}m accuracy)
          </p>
        )}
      </div>

      <div className="mt-3">
        {needsReason ? (
          // Late check-in needs a reason. Selfie + GPS already
          // captured; show the same chip picker as the per-user app
          // (check-capture.tsx) so the experience is identical.
          // After Submit → backend either auto-marks half-day (3+ hrs
          // past start) or pending review, both transparent here.
          <div className="space-y-3 rounded-xl border-2 border-amber-500 bg-amber-950/30 p-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              ⚠ You&apos;re past your shift cutoff
            </div>
            <p className="text-xs text-amber-100/80 leading-snug">
              Pick a reason. Your owner will see this in the admin
              attendance grid. Same chip you&apos;d see on the regular app.
            </p>

            <div className="flex flex-wrap gap-2">
              {REASON_CHIPS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setReasonChip(c)}
                  className={`rounded-full border px-3 py-2 text-xs transition active:scale-95 ${
                    reasonChip === c
                      ? "border-amber-400 bg-amber-500/30 text-amber-100 font-semibold"
                      : "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>

            <label className="block">
              <span className="text-[11px] font-medium text-amber-200/70">
                {reasonChip === "Other"
                  ? "Tell us more (required for 'Other') *"
                  : "Add a note (optional)"}
              </span>
              <textarea
                value={reasonNote}
                onChange={(e) => setReasonNote(e.target.value)}
                placeholder={
                  reasonChip === "Other"
                    ? "Type why you're late…"
                    : "e.g. bus broke down near Andheri"
                }
                rows={2}
                maxLength={300}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-amber-400 focus:outline-none resize-none"
              />
            </label>

            <div className="flex gap-2">
              <button
                onClick={() => {
                  setNeedsReason(false);
                  setReasonChip(null);
                  setReasonNote("");
                }}
                disabled={submitInflight}
                className="flex-1 rounded-xl border-2 border-slate-700 px-4 py-3 text-sm font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={() => submit(true)}
                disabled={!composedReason() || submitInflight}
                className="flex-1 rounded-xl bg-amber-500 px-4 py-3 text-sm font-semibold text-white hover:bg-amber-400 disabled:opacity-50"
              >
                {submitInflight ? "Submitting…" : "Submit & check in"}
              </button>
            </div>
          </div>
        ) : photoBlob ? (
          // Stacked layout: retake on top (secondary), check-in/out
          // below (primary). Putting the primary action at the bottom
          // keeps it under the user's thumb on phones; retake stays
          // visible but visually subordinate (outlined border vs.
          // filled emerald/rose).
          <div className="flex flex-col gap-3">
            <button
              onClick={retake}
              disabled={submitInflight}
              className="w-full rounded-xl border-2 border-slate-700 px-4 py-3 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:border-slate-500 disabled:opacity-50"
            >
              ↻ Retake photo
            </button>
            <button
              onClick={() => submit(false)}
              disabled={!ready || submitInflight}
              className={`w-full rounded-xl px-4 py-4 text-base font-semibold text-white transition ${
                mode === "in" ? "bg-emerald-500 hover:bg-emerald-400" : "bg-rose-500 hover:bg-rose-400"
              } disabled:opacity-50`}
            >
              {submitInflight ? "Submitting…" : mode === "in" ? "✓ Check in" : "✕ Check out"}
            </button>
          </div>
        ) : (
          <button
            onClick={capture}
            disabled={!!camError}
            className="w-full rounded-xl bg-indigo-500 px-4 py-4 text-base font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
          >
            📸 Take selfie
          </button>
        )}
      </div>
    </div>
  );
}

function SuccessView({
  emp,
  mode,
  time,
  onContinue,
}: {
  emp: Employee;
  mode: "in" | "out";
  time: string;
  onContinue: () => void;
}) {
  useEffect(() => {
    const t = setTimeout(onContinue, 3500);
    return () => clearTimeout(t);
  }, [onContinue]);

  // Pick the time-of-day greeting for THIS employee's name. Uses
  // the same helper as the per-user dashboard (`@/lib/greeting`)
  // so a kiosk check-in shows the same "Good morning, Hanif!" the
  // employee would see on their own app. Subtitle softly says
  // "Have a great shift" / "Thank you for today's work" depending
  // on direction.
  const g =
    mode === "in"
      ? checkInGreeting(emp.user?.name)
      : checkOutGreeting(emp.user?.name);

  const accent = mode === "in" ? "emerald" : "rose";

  return (
    <FullScreen>
      {/* Centered card with big emoji circle, headline, subtitle, time.
          Mirrors the mobile kiosk's centered modal (kiosk_screen.dart
          _showGreeting). Auto-dismisses after 3.5s so the next employee
          can tap without waiting. */}
      <div className="w-full max-w-sm rounded-3xl border border-slate-700 bg-slate-900/80 backdrop-blur p-8 text-center shadow-2xl">
        <div
          className={`mx-auto mb-5 flex h-24 w-24 items-center justify-center rounded-full text-6xl ${
            accent === "emerald"
              ? "bg-emerald-500/15 ring-2 ring-emerald-500/30"
              : "bg-rose-500/15 ring-2 ring-rose-500/30"
          }`}
        >
          {g.emoji}
        </div>
        <h2
          className={`text-2xl font-extrabold ${
            accent === "emerald" ? "text-emerald-300" : "text-rose-300"
          }`}
        >
          {g.headline}
        </h2>
        <p className="mt-2 text-sm text-slate-300">{g.subtitle}</p>
        <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-slate-800/80 border border-slate-700 px-4 py-1.5">
          <span
            className={`text-xs font-semibold uppercase tracking-wider ${
              accent === "emerald" ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            {mode === "in" ? "Checked in" : "Checked out"}
          </span>
          <span className="text-xs text-slate-400">·</span>
          <span className="text-xs font-mono text-slate-300">{time}</span>
        </div>
        <button
          onClick={onContinue}
          className="mt-6 block w-full text-xs text-slate-500 hover:text-slate-300"
        >
          Continue → (auto in 3s)
        </button>
      </div>
    </FullScreen>
  );
}

function ErrorView({ message, onBack }: { message: string; onBack: () => void }) {
  return (
    <FullScreen>
      <div className="text-center max-w-md">
        <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-rose-500/20 text-4xl">
          ⚠️
        </div>
        <h2 className="text-xl font-bold text-rose-400 mb-2">Something went wrong</h2>
        <p className="text-sm text-slate-300 mb-6">{message}</p>
        <button
          onClick={onBack}
          className="rounded-xl bg-indigo-500 px-6 py-3 text-base font-semibold text-white hover:bg-indigo-400"
        >
          Try again
        </button>
      </div>
    </FullScreen>
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function FullScreen({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      {children}
    </div>
  );
}

function Avatar({
  emp,
  size = "md",
}: {
  emp: Employee;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const dim =
    size === "sm" ? "h-10 w-10 text-base" :
    size === "md" ? "h-16 w-16 text-2xl" :
    size === "lg" ? "h-20 w-20 text-3xl" :
    "h-28 w-28 text-4xl";

  if (emp.user?.avatar_url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={emp.user.avatar_url}
        alt={emp.user.name || emp.employee_code}
        className={`${dim} rounded-full object-cover border-2 border-slate-700 mx-auto`}
      />
    );
  }

  const initials =
    (emp.user?.name || emp.employee_code)
      .split(" ")
      .map((p) => p[0]?.toUpperCase())
      .filter(Boolean)
      .slice(0, 2)
      .join("") || "?";

  return (
    <div
      className={`${dim} mx-auto rounded-full bg-indigo-500/20 border-2 border-indigo-500/40 text-indigo-300 font-bold flex items-center justify-center`}
    >
      {initials}
    </div>
  );
}

// Derive the kiosk picker state from today's attendance status.
// Same logic the picker UI uses to decide which button to show.
//
//   fresh      → no log yet, show Check In
//   checked_in → has check_in_at, no check_out_at, show Check Out
//   completed  → has both timestamps, show "already done" message
//   absent     → admin-marked absent, show "talk to owner"
type EmpState = "fresh" | "checked_in" | "completed" | "absent" | "on_leave";

function derivedState(s: TodayStatus | undefined): EmpState {
  if (!s) return "fresh";
  // Leave-trumps-absent: status="absent" produced by an APPROVED LEAVE
  // (source="leave") is a holiday, not a no-show. Only APPROVED leave
  // maps here — pending leave stays tappable (the request may still be
  // rejected and the employee may well turn up; see daily_roll_call's
  // pending_leave note). Half-day leave also stays tappable — the
  // employee works the other half.
  if (s.status === "absent" && s.source === "leave") return "on_leave";
  if (s.status === "absent") return "absent";
  if (s.check_in_at && s.check_out_at) return "completed";
  if (s.check_in_at) return "checked_in";
  return "fresh";
}

function StatusBadge({
  state,
  status,
}: {
  state: EmpState;
  status: TodayStatus | undefined;
}) {
  const base =
    "mt-1 text-[10px] font-semibold uppercase tracking-wider rounded-full px-2 py-0.5";
  if (state === "checked_in" && status?.check_in_at) {
    return (
      <span className={`${base} bg-emerald-500/20 text-emerald-300`}>
        ✓ in {formatTime(status.check_in_at)}
      </span>
    );
  }
  if (state === "completed" && status?.check_out_at) {
    return (
      <span className={`${base} bg-slate-700 text-slate-400`}>
        ✓ done {formatTime(status.check_out_at)}
      </span>
    );
  }
  if (state === "absent") {
    // The tile is still tappable in this state — the bottom-sheet
    // surfaces the "Override → Check In" path so a misclick on the
    // admin grid doesn't permanently lock the kiosk out.
    return (
      <span className={`${base} bg-rose-500/20 text-rose-300`}>
        marked absent · tap to override
      </span>
    );
  }
  if (state === "on_leave") {
    return (
      <span className={`${base} bg-indigo-500/20 text-indigo-300`}>
        🌴 on leave today
      </span>
    );
  }
  return <span className={`${base} bg-slate-800 text-slate-500`}>○ not yet</span>;
}

// Renders one section of the kiosk grid: a tinted header band (emoji
// + label + count) followed by the employee cards. The `tone` prop
// keys into a pre-baked Tailwind class set — Tailwind's JIT cannot
// scan dynamic class strings, so the classes are hard-coded per tone.
type SectionTone = "amber" | "indigo" | "slate";
const TONE_HEADER: Record<SectionTone, string> = {
  amber:
    "bg-amber-500/10 border-amber-500/40 text-amber-300",
  indigo:
    "bg-indigo-500/10 border-indigo-500/40 text-indigo-300",
  slate:
    "bg-slate-800/60 border-slate-700 text-slate-300",
};
const TONE_PILL: Record<SectionTone, string> = {
  amber: "bg-amber-500/25 text-amber-200",
  indigo: "bg-indigo-500/25 text-indigo-200",
  slate: "bg-slate-700 text-slate-200",
};

function KioskSection({
  emoji,
  label,
  tone,
  emps,
  statuses,
  onPick,
}: {
  emoji: string;
  label: string;
  tone: SectionTone;
  emps: Employee[];
  statuses: Record<number, TodayStatus>;
  onPick: (emp: Employee) => void;
}) {
  return (
    <div>
      <div
        className={`flex items-center gap-2 rounded-lg border px-3 py-2 mb-3 ${TONE_HEADER[tone]}`}
      >
        <span className="text-base leading-none">{emoji}</span>
        <span className="text-xs font-bold tracking-widest">{label}</span>
        <span
          className={`text-[10px] font-bold rounded-full px-2 py-0.5 ${TONE_PILL[tone]}`}
        >
          {emps.length}
        </span>
      </div>
      <KioskGrid emps={emps} statuses={statuses} onPick={onPick} />
    </div>
  );
}

function KioskGrid({
  emps,
  statuses,
  onPick,
}: {
  emps: Employee[];
  statuses: Record<number, TodayStatus>;
  onPick: (emp: Employee) => void;
}) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
      {emps.map((emp) => {
        const s = statuses[emp.id];
        const state = derivedState(s);
        return (
          <button
            key={emp.id}
            onClick={() => onPick(emp)}
            className="rounded-2xl border border-slate-700 bg-slate-900 hover:border-indigo-500 hover:bg-slate-800 transition p-4 flex flex-col items-center gap-2 active:scale-95"
          >
            <Avatar emp={emp} size="lg" />
            <div className="text-sm font-semibold truncate w-full text-center">
              {firstName(emp.user?.name) || emp.employee_code}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              {emp.shift || "—"}
            </div>
            <StatusBadge state={state} status={s} />
          </button>
        );
      })}
    </div>
  );
}

function firstName(name: string | null | undefined): string {
  if (!name) return "";
  return name.split(" ")[0];
}

function formatTime(ts: string | undefined | null): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return ts;
  }
}

function prettyError(raw: string, status: number): string {
  const lc = raw.toLowerCase();
  if (lc.includes("admin_or_kiosk_only")) return "This phone is not configured as a kiosk. Ask your owner.";
  if (lc.includes("needs_reason")) return "Please type why you're late — same as the regular app.";
  if (lc.includes("employee_not_in_your_company")) return "This employee isn't in your company.";
  if (lc.includes("already_checked_in")) return "This employee is already checked in today.";
  if (lc.includes("already_completed_today")) return "This employee already completed today's shift.";
  if (lc.includes("not_checked_in")) return "This employee hasn't checked in yet today.";
  if (lc.includes("weekly_off")) return "Today is a weekly off — no attendance to mark.";
  if (lc.includes("company_holiday")) return "Today is a company holiday.";
  if (lc.includes("location") || lc.includes("latitude")) return "Location required. Grant location permission.";
  if (lc.includes("selfie")) return "Selfie required. Grant camera permission.";
  if (status === 0 || lc.includes("fetch") || lc.includes("network")) return "No internet. Try again.";
  return raw;
}
