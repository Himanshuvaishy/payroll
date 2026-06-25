"use client";

// Shared dialog system — replaces native window.confirm / alert / prompt
// with styled, accessible modals (Esc to close, focus trap, body-scroll
// lock, role="dialog"). Mounted once via <DialogProvider> in the root
// layout; call sites use the useDialog() hook:
//
//   const { confirm, alert, prompt } = useDialog();
//   if (!(await confirm({ title: "Delete shift?", tone: "danger" }))) return;
//   await alert("Saved.");
//   const reason = await prompt({ title: "Reject reason", required: true, multiline: true });
//
// The useModalA11y() hook is also exported so existing hand-rolled modals
// can get Esc/focus-trap/body-lock without a full rewrite.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, X } from "lucide-react";

type Tone = "danger" | "default";

type ConfirmOptions = {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: Tone;
};
type AlertOptions = {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  tone?: Tone;
};
type PromptOptions = {
  title: string;
  body?: ReactNode;
  label?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  multiline?: boolean;
  required?: boolean;
};

type DialogState =
  | { kind: "confirm"; opts: ConfirmOptions; resolve: (v: boolean) => void }
  | { kind: "alert"; opts: AlertOptions; resolve: () => void }
  | { kind: "prompt"; opts: PromptOptions; resolve: (v: string | null) => void };

type DialogApi = {
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  alert: (opts: AlertOptions | string) => Promise<void>;
  prompt: (opts: PromptOptions) => Promise<string | null>;
};

const DialogContext = createContext<DialogApi | null>(null);

export function useDialog(): DialogApi {
  const ctx = useContext(DialogContext);
  if (!ctx)
    throw new Error("useDialog must be used within <DialogProvider>");
  return ctx;
}

// ---- a11y hook reusable by any modal ----
// Locks body scroll, focuses the first focusable element, traps Tab,
// and calls onClose on Escape. Restores focus to the previously-active
// element on unmount.
export function useModalA11y(
  ref: RefObject<HTMLElement | null>,
  { open = true, onClose }: { open?: boolean; onClose?: () => void }
) {
  useEffect(() => {
    if (!open) return;
    const node = ref.current;
    const prevActive = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusables = (): HTMLElement[] => {
      if (!node) return [];
      return Array.from(
        node.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    };

    // defer initial focus a tick so the node is painted
    const t = setTimeout(() => {
      const f = focusables();
      (f[0] ?? node)?.focus?.();
    }, 0);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose?.();
      } else if (e.key === "Tab") {
        const f = focusables();
        if (f.length === 0) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      prevActive?.focus?.();
    };
  }, [open, onClose, ref]);
}

// ---- generic modal shell ----
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = "md",
  closeOnBackdrop = true,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
  closeOnBackdrop?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useModalA11y(ref, { open, onClose });
  if (!mounted || !open) return null;
  const width =
    size === "sm" ? "max-w-sm" : size === "lg" ? "max-w-2xl" : "max-w-md";
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-[1px]" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        className={`relative w-full ${width} rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900`}
      >
        {title != null && (
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <h2 className="text-[13px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 focus-visible:ring-2 focus-visible:ring-indigo-500 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>
        )}
        <div className="px-4 py-4">{children}</div>
        {footer != null && (
          <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3 dark:border-slate-800">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

const btnPrimary =
  "rounded-lg px-4 py-2 text-[13px] font-medium text-white focus-visible:ring-2 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900";
const btnSecondary =
  "rounded-lg border border-slate-300 px-4 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800";

function DialogOverlay({
  state,
  onAccept,
  onCancel,
  promptValue,
  setPromptValue,
}: {
  state: DialogState;
  onAccept: () => void;
  onCancel: () => void;
  promptValue: string;
  setPromptValue: (v: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useModalA11y(ref, { open: true, onClose: onCancel });

  const tone: Tone =
    state.kind === "prompt" ? "default" : state.opts.tone ?? "default";
  const danger = tone === "danger";
  const primaryColor = danger
    ? "bg-rose-600 hover:bg-rose-500 focus-visible:ring-rose-500"
    : "bg-indigo-600 hover:bg-indigo-500 focus-visible:ring-indigo-500";

  const confirmLabel =
    ("confirmLabel" in state.opts && state.opts.confirmLabel) ||
    (state.kind === "confirm" ? (danger ? "Delete" : "Confirm") : "OK");
  const cancelLabel =
    (state.kind !== "alert" &&
      "cancelLabel" in state.opts &&
      state.opts.cancelLabel) ||
    "Cancel";

  const requiredEmpty =
    state.kind === "prompt" &&
    !!state.opts.required &&
    !promptValue.trim();

  return createPortal(
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-[1px]" />
      <div
        ref={ref}
        role={state.kind === "alert" ? "alertdialog" : "dialog"}
        aria-modal="true"
        className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-start gap-3">
          {danger && (
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400">
              <AlertTriangle className="h-4 w-4" strokeWidth={2} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {state.opts.title}
            </h2>
            {state.opts.body != null && (
              <div className="mt-1 text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
                {state.opts.body}
              </div>
            )}

            {state.kind === "prompt" && (
              <div className="mt-3">
                {state.opts.label && (
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                    {state.opts.label}
                  </label>
                )}
                {state.opts.multiline ? (
                  <textarea
                    autoFocus
                    rows={3}
                    value={promptValue}
                    placeholder={state.opts.placeholder}
                    onChange={(e) => setPromptValue(e.target.value)}
                    className="w-full resize-none rounded-lg border border-slate-300 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                  />
                ) : (
                  <input
                    autoFocus
                    value={promptValue}
                    placeholder={state.opts.placeholder}
                    onChange={(e) => setPromptValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !requiredEmpty) onAccept();
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                  />
                )}
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          {state.kind !== "alert" && (
            <button type="button" onClick={onCancel} className={btnSecondary}>
              {cancelLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onAccept}
            disabled={requiredEmpty}
            className={`${btnPrimary} ${primaryColor} disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DialogState | null>(null);
  const [promptValue, setPromptValue] = useState("");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const confirm = useCallback(
    (opts: ConfirmOptions) =>
      new Promise<boolean>((resolve) =>
        setState({ kind: "confirm", opts, resolve })
      ),
    []
  );
  const alert = useCallback(
    (opts: AlertOptions | string) =>
      new Promise<void>((resolve) =>
        setState({
          kind: "alert",
          opts: typeof opts === "string" ? { title: opts } : opts,
          resolve,
        })
      ),
    []
  );
  const prompt = useCallback(
    (opts: PromptOptions) =>
      new Promise<string | null>((resolve) => {
        setPromptValue(opts.defaultValue ?? "");
        setState({ kind: "prompt", opts, resolve });
      }),
    []
  );

  const api = useMemo<DialogApi>(
    () => ({ confirm, alert, prompt }),
    [confirm, alert, prompt]
  );

  const cancel = useCallback(() => {
    setState((s) => {
      if (!s) return null;
      if (s.kind === "confirm") s.resolve(false);
      else if (s.kind === "prompt") s.resolve(null);
      else s.resolve();
      return null;
    });
  }, []);

  const accept = useCallback(() => {
    setState((s) => {
      if (!s) return null;
      if (s.kind === "confirm") s.resolve(true);
      else if (s.kind === "prompt") {
        if (s.opts.required && !promptValue.trim()) return s; // block close
        s.resolve(promptValue);
      } else s.resolve();
      return null;
    });
  }, [promptValue]);

  return (
    <DialogContext.Provider value={api}>
      {children}
      {mounted && state && (
        <DialogOverlay
          state={state}
          onAccept={accept}
          onCancel={cancel}
          promptValue={promptValue}
          setPromptValue={setPromptValue}
        />
      )}
    </DialogContext.Provider>
  );
}
