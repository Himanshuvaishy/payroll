"use client";

import { useEffect, useRef, useState } from "react";

// Listed first because the manager said this is the most common
// late-check-in reason in the kitchen team (2026-05-26): people
// show up on time but forget to tap check-in until 15-30 min in.
// Admins can use this signal to differentiate "actually late" from
// "punctual but forgot the app". Same chip on mobile (attendance.dart).
const LATE_REASON_CHIPS = [
  "Came on time, forgot to mark attendance",
  "Traffic / vehicle issue",
  "Public transport delay",
  "Family emergency",
  "Health / unwell",
  "Other",
];

// Early-checkout reasons — used when an employee tries to tap out
// before completing 8 hours. Same chip shape as the late-check-in
// list so the dialog UX stays consistent; only the wording differs.
const EARLY_OUT_REASON_CHIPS = [
  "Half-day approved by manager",
  "Family emergency",
  "Health / feeling unwell",
  "Personal errand",
  "Travel / commute issue",
  "Other",
];

export function CheckCaptureModal({
  mode,
  busy,
  submitError,
  needsReason,
  earlyCheckoutHours,
  earlyCheckoutRequired,
  onCancel,
  onSubmit,
}: {
  mode: "in" | "out";
  busy: boolean;
  submitError?: string | null;
  needsReason?: boolean;
  // When the backend trips the 8h gate it sends back the hours worked
  // and the required minimum so we can render the heads-up panel
  // ("You've only worked 6.4h of 8h"). Both optional — the reason step
  // also gets used for the late check-in flow, which doesn't have them.
  earlyCheckoutHours?: number | null;
  earlyCheckoutRequired?: number | null;
  onCancel: () => void;
  onSubmit: (selfie: Blob, coords: GeolocationCoordinates, reason?: string) => void;
}) {
  // Whether this `needsReason` ask is for a late check-in or an early
  // check-out is driven by mode + the flag. Reason chips, header copy,
  // and the submit-button label all swap based on this. The on-the-wire
  // payload field name is set on the parent page (early_checkout_reason
  // vs late_reason), so this component stays purely presentational.
  const isEarlyCheckout = mode === "out" && !!needsReason;
  const REASON_CHIPS = isEarlyCheckout ? EARLY_OUT_REASON_CHIPS : LATE_REASON_CHIPS;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [step, setStep] = useState<"prep" | "preview" | "reason">("prep");
  const [reasonChip, setReasonChip] = useState<string>("");
  const [reasonText, setReasonText] = useState<string>("");
  const [coords, setCoords] = useState<GeolocationCoordinates | null>(null);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [locReady, setLocReady] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Detect iOS so we can surface Safari-specific instructions when
  // location fails. Three Salad House owners use iPhone — 2 of 3 were
  // hitting silent timeouts before, which is iOS Safari's behaviour
  // when high-accuracy GPS doesn't fix within 15s.
  const isIOS =
    typeof navigator !== "undefined" &&
    /iPhone|iPad|iPod/i.test(navigator.userAgent);

  function requestLocation() {
    if (!("geolocation" in navigator)) {
      setErr("Your browser doesn't support location services.");
      return;
    }
    setErr(null);
    setLocReady(false);

    // iOS Safari: high-accuracy GPS frequently times out indoors. Try
    // low-accuracy first (network/WiFi positioning is fast and good
    // enough for attendance), then upgrade to high accuracy in the
    // background if it succeeds. Chrome/desktop get high accuracy
    // directly because they typically have it ready.
    const opts: PositionOptions = isIOS
      ? { enableHighAccuracy: false, timeout: 25000, maximumAge: 60_000 }
      : { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 };

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords(pos.coords);
        setLocReady(true);
        // iOS background-upgrade to high-accuracy. If it fires within
        // a few seconds we replace the coarse coords; if it doesn't,
        // the coarse fix is still good enough to submit.
        if (isIOS) {
          navigator.geolocation.getCurrentPosition(
            (better) => setCoords(better.coords),
            () => {},
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
          );
        }
      },
      (e) => {
        const safariFix = isIOS
          ? " On iPhone: Settings → Safari → Location → Allow, then come back and tap Retry."
          : " In Chrome: click the lock icon next to the URL → Site settings → Location → Allow, then tap Retry.";
        const friendly =
          e.code === 1
            ? "Permission denied." + safariFix
            : e.code === 2
              ? "Could not find your location. Make sure GPS / Location Services are ON, then tap Retry."
              : e.code === 3
                ? "Timed out while finding your location. Tap Retry — sometimes it works on the second attempt."
                : e.message;
        setErr(`Location: ${friendly}`);
      },
      opts
    );
  }

  useEffect(() => {
    let cancelled = false;

    async function startCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Could not access camera";
        setErr(`Camera: ${msg}. Please allow camera access and try again.`);
      }
    }

    void startCamera();
    void requestLocation();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (photoUrl) URL.revokeObjectURL(photoUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function capture() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) {
      setErr("Camera not ready yet.");
      return;
    }
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, w, h);
    canvas.toBlob(
      (b) => {
        if (!b) {
          setErr("Could not capture photo.");
          return;
        }
        if (photoUrl) URL.revokeObjectURL(photoUrl);
        setPhotoBlob(b);
        setPhotoUrl(URL.createObjectURL(b));
        setStep("preview");
      },
      "image/jpeg",
      0.85
    );
  }

  function retake() {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    setPhotoUrl(null);
    setPhotoBlob(null);
    setStep("prep");
  }

  function confirm() {
    if (!photoBlob || !coords) return;
    onSubmit(photoBlob, coords);
  }

  function confirmWithReason() {
    if (!photoBlob || !coords) return;
    const reason = reasonChip === "Other" || reasonChip === ""
      ? reasonText.trim()
      : `${reasonChip}${reasonText.trim() ? ` — ${reasonText.trim()}` : ""}`;
    if (!reason) return;
    onSubmit(photoBlob, coords, reason);
  }

  // When parent reports backend asked for a reason, jump to reason step.
  useEffect(() => {
    if (needsReason) setStep("reason");
  }, [needsReason]);

  // BUGFIX (retake): the <video> element only renders when step==="prep",
  // so going preview → retake → prep mounts a FRESH video tag whose
  // srcObject is null. The original startCamera() effect runs once and
  // doesn't re-attach. Re-attach the live MediaStream every time we land
  // on prep so retake shows a working camera preview again.
  useEffect(() => {
    if (step !== "prep") return;
    const v = videoRef.current;
    const s = streamRef.current;
    if (v && s && v.srcObject !== s) {
      v.srcObject = s;
      v.play().catch(() => {});
    }
  }, [step]);

  const ready = cameraReady && locReady && !err;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/80 p-2 sm:p-8">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold tracking-tight">
              {mode === "in" ? "Check in" : "Check out"}
            </h3>
            <p className="text-xs text-slate-500">
              We need a quick selfie and your location to record this.
            </p>
          </div>
          <button onClick={onCancel} className="text-sm text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200">
            ✕
          </button>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-2 text-[11px]">
          <PermPill label="Camera" ok={cameraReady} />
          <PermPill label="Location" ok={locReady} />
        </div>

        {step === "prep" && (
          <>
            <div className="aspect-square w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
              <video
                ref={videoRef}
                playsInline
                muted
                className="h-full w-full object-cover"
                style={{ transform: "scaleX(-1)" }}
              />
            </div>
            <canvas ref={canvasRef} className="hidden" />

            {err && (
              <div className="mt-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                <div>{err}</div>
                {err.startsWith("Location") && (
                  <button
                    type="button"
                    onClick={requestLocation}
                    className="mt-2 inline-flex items-center gap-1 rounded-md border border-rose-700 px-2 py-1 text-rose-700 dark:text-rose-300 hover:bg-rose-900/40"
                  >
                    🔄 Retry location
                  </button>
                )}
              </div>
            )}

            <div className="mt-4 flex gap-2">
              <button
                onClick={onCancel}
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2.5 text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={capture}
                disabled={!ready}
                className="flex-1 rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
              >
                📸 Take selfie
              </button>
            </div>
            {!ready && !err && (
              <p className="mt-3 text-center text-[11px] text-slate-500">
                Waiting for camera &amp; location permissions…
              </p>
            )}
          </>
        )}

        {step === "preview" && (
          <>
            {photoUrl && (
              <div className="aspect-square w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoUrl} alt="Selfie preview" className="h-full w-full object-cover" />
              </div>
            )}

            {submitError && (
              <div className="mt-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                ⚠ {submitError}
              </div>
            )}

            {coords && (
              <div className="mt-3 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50 dark:bg-indigo-950/40 px-3 py-2 text-xs text-indigo-700 dark:text-indigo-300">
                📍 {coords.latitude.toFixed(5)}, {coords.longitude.toFixed(5)}
                {typeof coords.accuracy === "number" && (
                  <span className="ml-1 text-indigo-700/60">
                    (±{Math.round(coords.accuracy)} m)
                  </span>
                )}
              </div>
            )}

            <div className="mt-4 flex gap-2">
              <button
                onClick={retake}
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2.5 text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Retake
              </button>
              <button
                onClick={confirm}
                disabled={busy || !photoBlob || !coords}
                className={`flex-1 rounded-lg px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60 ${
                  mode === "in"
                    ? "bg-emerald-500 hover:bg-emerald-400"
                    : "bg-rose-500 hover:bg-rose-400"
                }`}
              >
                {busy ? "Sending…" : mode === "in" ? "Confirm check in" : "Confirm check out"}
              </button>
            </div>
          </>
        )}

        {step === "reason" && (
          <>
            <div className="rounded-xl border border-amber-300 bg-amber-900/20 p-4">
              {isEarlyCheckout ? (
                <>
                  <div className="text-sm font-semibold text-amber-700 dark:text-amber-300">🕓 Leaving early</div>
                  <p className="mt-1 text-xs text-amber-800/70">
                    {typeof earlyCheckoutHours === "number" &&
                    typeof earlyCheckoutRequired === "number" ? (
                      <>
                        You&apos;ve worked <strong>{earlyCheckoutHours.toFixed(1)}h</strong> so
                        far — the minimum is <strong>{earlyCheckoutRequired}h</strong>. Please
                        tell us why you&apos;re leaving early. Your manager will be notified.
                      </>
                    ) : (
                      <>
                        You haven&apos;t completed the minimum 8 hours yet. Please tell us why
                        you&apos;re leaving early — your manager will be notified.
                      </>
                    )}
                  </p>
                </>
              ) : (
                <>
                  <div className="text-sm font-semibold text-amber-700 dark:text-amber-300">⚠ Late check-in</div>
                  <p className="mt-1 text-xs text-amber-800/70">
                    You&apos;re past your shift window. You can still mark attendance — pick a
                    reason and your admin will review it.
                  </p>
                </>
              )}
            </div>

            <div className="mt-4">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">Reason</div>
              <div className="flex flex-wrap gap-2">
                {REASON_CHIPS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setReasonChip(c)}
                    className={`rounded-full border px-3 py-1.5 text-xs transition ${
                      reasonChip === c
                        ? "border-indigo-400 bg-indigo-100 dark:bg-indigo-950 text-indigo-800"
                        : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <label className="mt-4 block">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                {reasonChip === "Other" ? "Tell us more *" : "Add a note (optional)"}
              </span>
              <textarea
                rows={2}
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
                placeholder={
                  reasonChip === "Other"
                    ? "What happened?"
                    : "Anything you want admin to know"
                }
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </label>

            {submitError && (
              <div className="mt-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                ⚠ {submitError}
              </div>
            )}

            <div className="mt-4 flex gap-2">
              <button
                onClick={() => setStep("preview")}
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2.5 text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Back
              </button>
              <button
                onClick={confirmWithReason}
                disabled={
                  busy ||
                  !reasonChip ||
                  (reasonChip === "Other" && !reasonText.trim())
                }
                className="flex-1 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-amber-400 disabled:opacity-60"
              >
                {busy
                  ? "Sending…"
                  : isEarlyCheckout
                    ? "Confirm early checkout"
                    : "Submit for review"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PermPill({ label, ok }: { label: string; ok: boolean }) {
  return (
    <div
      className={`flex items-center gap-2 rounded-lg border px-2 py-1 ${
        ok
          ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
          : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400"
      }`}
    >
      <span>{ok ? "✓" : "…"}</span>
      <span className="font-medium">{label}</span>
      <span className="ml-auto text-[10px] uppercase tracking-wider opacity-70">
        {ok ? "ready" : "asking"}
      </span>
    </div>
  );
}
