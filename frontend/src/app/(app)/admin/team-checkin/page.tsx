"use client";

/**
 * Team Check-In — owner / admin uses ONE shared phone (logged in as
 * themselves) to mark attendance for any employee.
 *
 * Use case: kitchen team arrives, only one phone at the back door.
 * Owner is already logged into the web app on that phone. Opens this
 * page → sees employee grid → each employee in turn:
 *   1. Taps their face
 *   2. Picks Check-In or Check-Out
 *   3. Takes selfie (browser camera)
 *   4. GPS captured automatically
 *   5. Backend marks attendance UNDER THE EMPLOYEE'S record
 *   6. Returns to grid for next employee
 *
 * Same downstream behaviour as the per-user check-in: late stamp,
 * auto-shift detection, auto-checkout cron, snapshot SMS, dashboard,
 * /admin/attendance grid all populate naturally. Just a different
 * entry point (POST /api/v1/admin/attendance/check-in).
 *
 * No new auth, no PIN, no APK update — works on any phone's browser
 * once the owner is logged in.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CameraOff,
  Check,
  MapPin,
  RotateCcw,
  TriangleAlert,
  X,
} from "lucide-react";
import { api, getToken, getCompanySlug } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:4100/api/v1";

type Employee = {
  id: number;
  employee_code: string;
  user: { id: number; name: string | null; avatar_url: string | null } | null;
  shift: string | null;
  status: string;
};

type Step =
  | { kind: "roster" }
  | { kind: "picked"; emp: Employee }
  | { kind: "capture"; emp: Employee; mode: "in" | "out" }
  | { kind: "submitting"; emp: Employee; mode: "in" | "out" }
  | { kind: "success"; emp: Employee; mode: "in" | "out"; time: string }
  | { kind: "error"; message: string; back: Step };

export default function TeamCheckinPage() {
  const router = useRouter();
  const { me, loading } = useAuth();
  const isOwnerOrAdmin = me?.role === "owner" || me?.role === "admin";

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const [step, setStep] = useState<Step>({ kind: "roster" });

  useEffect(() => {
    if (loading) return;
    if (!isOwnerOrAdmin) router.replace("/dashboard");
  }, [loading, isOwnerOrAdmin, router]);

  useEffect(() => {
    if (!isOwnerOrAdmin) return;
    void loadRoster();
  }, [isOwnerOrAdmin]);

  async function loadRoster() {
    setListLoading(true);
    try {
      const r = await api<{ data: Employee[] }>("/employees");
      const active = r.data.filter((e) => (e.status ?? "active") === "active");
      setEmployees(active);
    } catch (e) {
      setStep({
        kind: "error",
        message: e instanceof Error ? e.message : "Could not load roster",
        back: { kind: "roster" },
      });
    } finally {
      setListLoading(false);
    }
  }

  if (loading || !isOwnerOrAdmin) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-slate-500">
        Loading…
      </div>
    );
  }

  // Filter for the picker
  const filtered = employees.filter((e) => {
    if (!filter.trim()) return true;
    const q = filter.toLowerCase();
    return (
      e.employee_code.toLowerCase().includes(q) ||
      (e.user?.name || "").toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      {step.kind === "roster" && (
        <>
          <PageHeader
            title="Team check-in"
            subtitle="Mark attendance for any employee from this shared phone. Each employee takes their own selfie + GPS is captured automatically. Appears in admin Daily Attendance + late report exactly like the per-user app."
          />

          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search by name or employee code…"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-[13px] focus:border-indigo-500 focus:outline-none"
          />

          {listLoading ? (
            <div className="text-sm text-slate-500 py-8 text-center">
              Loading employees…
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {filtered.map((emp) => (
                <button
                  key={emp.id}
                  onClick={() => setStep({ kind: "picked", emp })}
                  className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-indigo-500 hover:bg-indigo-50 dark:hover:bg-slate-800 transition p-4 flex flex-col items-center gap-2 active:scale-95"
                >
                  <Avatar emp={emp} size="lg" />
                  <div className="text-sm font-semibold truncate w-full text-center text-slate-900 dark:text-slate-100">
                    {firstName(emp.user?.name) || emp.employee_code}
                  </div>
                  <div className="text-xs text-slate-500">
                    {emp.shift || "—"}
                  </div>
                </button>
              ))}
              {filtered.length === 0 && (
                <div className="col-span-full text-center text-sm text-slate-500 py-8">
                  No employees match &quot;{filter}&quot;.
                </div>
              )}
            </div>
          )}
        </>
      )}

      {step.kind === "picked" && (
        <PickedView
          emp={step.emp}
          onCheckIn={() => setStep({ kind: "capture", emp: step.emp, mode: "in" })}
          onCheckOut={() => setStep({ kind: "capture", emp: step.emp, mode: "out" })}
          onBack={() => setStep({ kind: "roster" })}
        />
      )}

      {step.kind === "capture" && (
        <CaptureView
          emp={step.emp}
          mode={step.mode}
          onSubmitting={() => setStep({ kind: "submitting", emp: step.emp, mode: step.mode })}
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
        <CenteredCard>
          <div className="text-center">
            <div className="inline-block animate-spin rounded-full border-4 border-indigo-600 border-t-transparent w-14 h-14 mb-4" />
            <p className="text-base">Marking attendance…</p>
          </div>
        </CenteredCard>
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
  onCheckIn,
  onCheckOut,
  onBack,
}: {
  emp: Employee;
  onCheckIn: () => void;
  onCheckOut: () => void;
  onBack: () => void;
}) {
  return (
    <CenteredCard>
      <div className="w-full max-w-sm text-center">
        <Avatar emp={emp} size="xl" />
        <h2 className="mt-4 text-2xl font-bold text-slate-900 dark:text-slate-100">
          {emp.user?.name || emp.employee_code}
        </h2>
        <p className="mt-1 text-xs uppercase tracking-wider text-slate-500">
          {emp.employee_code} · {emp.shift || "—"}
        </p>

        <div className="mt-6 space-y-3">
          <button
            onClick={onCheckIn}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-4 text-base font-semibold text-white hover:bg-emerald-500 active:scale-95 transition"
          >
            <Check className="h-5 w-5" strokeWidth={2} />
            Check in
          </button>
          <button
            onClick={onCheckOut}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-4 text-base font-semibold text-white hover:bg-rose-500 active:scale-95 transition"
          >
            <X className="h-5 w-5" strokeWidth={2} />
            Check out
          </button>
          <button
            onClick={onBack}
            className="flex w-full items-center justify-center gap-1.5 text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 py-2"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={2} />
            Not me, go back
          </button>
        </div>
      </div>
    </CenteredCard>
  );
}

function CaptureView({
  emp,
  mode,
  onSubmitting,
  onSuccess,
  onError,
  onBack,
}: {
  emp: Employee;
  mode: "in" | "out";
  onSubmitting: () => void;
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
            : "Could not access camera. Please grant camera permission to your browser.",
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
          setLocError(err.message || "Could not get location. Please grant location permission.");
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

  async function submit() {
    if (!photoBlob || !location) return;
    onSubmitting();
    try {
      const form = new FormData();
      form.set("employee_id", String(emp.id));
      form.set("latitude", String(location.latitude));
      form.set("longitude", String(location.longitude));
      if (location.accuracy != null) form.set("accuracy", String(location.accuracy));
      form.set("selfie", photoBlob, `selfie-${emp.id}.jpg`);

      const url = `${API_BASE}/admin/attendance/check-${mode === "in" ? "in" : "out"}`;
      const token = getToken();
      const slug = getCompanySlug();
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;
      if (slug) headers["X-Company-Slug"] = slug;

      const r = await fetch(url, { method: "POST", headers, body: form });
      if (!r.ok) {
        const text = await r.text();
        let msg = `HTTP ${r.status}`;
        try {
          const parsed = JSON.parse(text);
          msg = parsed.message || parsed.error || text;
        } catch {
          msg = text || msg;
        }
        onError(prettyError(msg, r.status));
        return;
      }
      const data = await r.json();
      const log = data.data;
      const ts = mode === "in" ? log?.check_in_at : log?.check_out_at;
      onSuccess(formatTime(ts));
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not submit. Check internet connection.");
    }
  }

  const ready = photoBlob && location && !camError && !locError;

  return (
    <div className="max-w-md mx-auto space-y-3">
      <header className="flex items-center justify-between">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2} />
          Back
        </button>
        <div className="text-xs text-slate-600 dark:text-slate-400">
          {firstName(emp.user?.name) || emp.employee_code} ·{" "}
          {mode === "in" ? "Check in" : "Check out"}
        </div>
      </header>

      <div className="relative w-full aspect-square overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
        {photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl} alt="selfie preview" className="w-full h-full object-cover" />
        ) : (
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
            style={{ transform: "scaleX(-1)" /* mirror like a real selfie */ }}
          />
        )}
        <canvas ref={canvasRef} className="hidden" />
        {camError && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-rose-900/80 px-4 text-center text-sm text-white">
            <CameraOff className="h-5 w-5 shrink-0" strokeWidth={2} />
            {camError}
          </div>
        )}
      </div>

      <div>
        {locating ? (
          <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500 text-center">
            <MapPin className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            Getting location…
          </p>
        ) : locError ? (
          <p className="flex items-center justify-center gap-1.5 text-xs text-rose-600 dark:text-rose-400 text-center">
            <MapPin className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            {locError}
          </p>
        ) : (
          <p className="flex items-center justify-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300 text-center">
            <MapPin className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            Location captured ({location?.accuracy?.toFixed(0)}m accuracy)
          </p>
        )}
      </div>

      {photoBlob ? (
        <div className="flex gap-3">
          <button
            onClick={retake}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-4 text-base font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-4 w-4" strokeWidth={2} />
            Retake
          </button>
          <button
            onClick={submit}
            disabled={!ready}
            className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-4 text-base font-semibold text-white transition ${
              mode === "in" ? "bg-emerald-600 hover:bg-emerald-500" : "bg-rose-600 hover:bg-rose-500"
            } disabled:opacity-50`}
          >
            {mode === "in" ? (
              <>
                <Check className="h-5 w-5" strokeWidth={2} />
                Check in
              </>
            ) : (
              <>
                <X className="h-5 w-5" strokeWidth={2} />
                Check out
              </>
            )}
          </button>
        </div>
      ) : (
        <button
          onClick={capture}
          disabled={!!camError}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-4 text-base font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <Camera className="h-5 w-5" strokeWidth={2} />
          Take selfie
        </button>
      )}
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
    const t = setTimeout(onContinue, 3000);
    return () => clearTimeout(t);
  }, [onContinue]);

  return (
    <CenteredCard>
      <div className="text-center">
        <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
          <Check className="h-8 w-8" strokeWidth={2} />
        </div>
        <h2 className="text-xl font-bold text-emerald-700 dark:text-emerald-400">
          {mode === "in" ? "Checked in" : "Checked out"}
        </h2>
        <p className="mt-2 text-base text-slate-900 dark:text-slate-100">
          {emp.user?.name || emp.employee_code}
        </p>
        <p className="mt-1 text-sm text-slate-500">{time}</p>
        <button
          onClick={onContinue}
          className="mt-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
        >
          Continue
          <ArrowRight className="h-4 w-4" strokeWidth={2} />
          (auto in 3s)
        </button>
      </div>
    </CenteredCard>
  );
}

function ErrorView({ message, onBack }: { message: string; onBack: () => void }) {
  return (
    <CenteredCard>
      <div className="text-center max-w-md">
        <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-rose-500/20 text-rose-600 dark:text-rose-400">
          <TriangleAlert className="h-7 w-7" strokeWidth={2} />
        </div>
        <h2 className="text-lg font-bold text-rose-700 dark:text-rose-400 mb-2">
          Something went wrong
        </h2>
        <p className="text-sm text-slate-700 dark:text-slate-300 mb-4">{message}</p>
        <button
          onClick={onBack}
          className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          Try again
        </button>
      </div>
    </CenteredCard>
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function CenteredCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 min-h-[60vh] flex items-center justify-center">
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
    size === "md" ? "h-14 w-14 text-xl" :
    size === "lg" ? "h-20 w-20 text-2xl" :
    "h-28 w-28 text-3xl";

  if (emp.user?.avatar_url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={emp.user.avatar_url}
        alt={emp.user.name || emp.employee_code}
        className={`${dim} rounded-full object-cover border border-slate-200 dark:border-slate-700 mx-auto`}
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
      className={`${dim} mx-auto rounded-full bg-indigo-100 dark:bg-indigo-500/20 border border-indigo-300 dark:border-indigo-500/40 text-indigo-700 dark:text-indigo-300 font-bold flex items-center justify-center`}
    >
      {initials}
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
  if (lc.includes("employee_not_in_your_company")) return "This employee isn't in your company.";
  if (lc.includes("already_checked_in")) return "This employee is already checked in today.";
  if (lc.includes("already_completed_today")) return "This employee already completed today's shift.";
  if (lc.includes("not_checked_in")) return "This employee hasn't checked in yet today.";
  if (lc.includes("weekly_off")) return "Today is a weekly off — no attendance to mark.";
  if (lc.includes("company_holiday")) return "Today is a company holiday.";
  if (lc.includes("location") || lc.includes("latitude")) return "Location required. Grant location permission to your browser.";
  if (lc.includes("selfie")) return "Selfie required. Grant camera permission.";
  if (lc.includes("admin_only")) return "Only owner / admin can use Team Check-In.";
  if (status === 0 || lc.includes("fetch") || lc.includes("network")) return "No internet. Try again.";
  return raw;
}
