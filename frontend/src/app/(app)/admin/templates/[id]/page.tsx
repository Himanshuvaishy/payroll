"use client";

/**
 * /admin/templates/[id] — edit one HR template, OR create a new one
 * when `id === "new"`. Live preview pane renders the body with sample
 * merge fields so admin can verify placeholders are spelled correctly
 * before saving.
 */

import { use, useEffect, useRef, useState, FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  AlertTriangle,
  X,
  Copy,
  FileDown,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Eye,
  Download,
  RefreshCw,
  ExternalLink,
  MoreVertical,
  CheckCheck,
  ChevronLeft,
  Info,
  Mail,
  MailOpen,
  Archive,
  Trash2,
  Star,
  Reply,
  Forward,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";
import { useDialog, useModalA11y } from "@/components/ui/dialog";
import { SkeletonRows } from "@/components/ui/skeleton";

type Template = {
  id: number;
  code: string;
  title: string;
  team: string;
  category: string;
  body: string;
  channel: string;
  active: boolean;
  // Optional file attachment (PDF / DOC / image, 10 MB cap). Lives
  // under /uploads/template-attachments/<id>/...; null when nothing
  // is attached. Added 2026-06-04 so HR can stash the actual job
  // brief / offer letter PDF on templates that say "find attached".
  attachment_path: string | null;
  attachment_filename: string | null;
  attachment_mime: string | null;
  attachment_size_bytes: number | null;
  inserted_at: string;
  updated_at: string;
};

type AttachmentMeta = {
  path: string;
  filename: string;
  mime: string;
  size_bytes: number;
};

function fmtFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

// Maps a MIME type to the matching lucide icon. PDFs + Word docs use
// FileText, images use Image, everything else falls back to the
// generic Paperclip. Returns a rendered <icon /> so callers can drop
// it straight into JSX (replaced the old emoji-string helper).
function FileIcon({
  mime,
  className,
}: {
  mime: string | null;
  className?: string;
}) {
  if (mime && mime.startsWith("image/")) return <ImageIcon className={className} strokeWidth={2} />;
  if (mime === "application/pdf") return <FileText className={className} strokeWidth={2} />;
  if (mime && (mime.includes("word") || mime.includes("msword")))
    return <FileText className={className} strokeWidth={2} />;
  return <Paperclip className={className} strokeWidth={2} />;
}

// True when the file can be rendered inline in the browser. PDF
// works via <iframe>, images via <img>. DOC / DOCX need either
// download or Google's online viewer (which we won't depend on);
// for those we just hide the View button and keep Download.
function canPreviewInline(mime: string | null): boolean {
  if (!mime) return false;
  return mime === "application/pdf" || mime.startsWith("image/");
}

// Sample data used for live preview rendering — covers every field
// the seeded templates reference. The admin edits a template, sees
// what a real send would look like for this fake record. Once
// Phase 2 lands (per-employee send from /admin/employees/[id]) the
// employee.* keys come from the real employee row; trial.*,
// position, candidate.* are filled in at send-time by the admin in
// the Send dialog.
const SAMPLE_MERGE = {
  employee: {
    name: "Sample Employee",
    first_name: "Sample",
    date_of_joining: new Date().toISOString().slice(0, 10),
    shift_name: "Morning (7 AM – 4 PM)",
    shift_start_time: "07:00 AM",
    reporting_time: "07:00 AM",
    designation: "Cook",
    department: "Kitchen",
    last_working_date: "—",
  },
  company: {
    name: "The Salad House",
  },
  hr: {
    name: "Om",
  },
  // Fields the admin fills in when sending — kept in SAMPLE_MERGE so
  // the live preview renders cleanly instead of flagging them as
  // "unresolved placeholders".
  position: "Junior Software Engineer (ERP)",
  candidate: {
    name: "Sample Candidate",
    first_name: "Sample",
  },
  trial: {
    date: "2026-06-04",
    reporting_time: "2:00 PM",
    start_time: "2:30 PM",
    plating_time: "3:30 PM",
  },
  today: new Date().toISOString().slice(0, 10),
};

// Built-in starter labels. The dropdown is dynamic now — categories
// can be any string the admin types via "+ New category" — but
// these labels stay for the seven seed values so they read nicely.
// Anything not in this map falls back to title-cased category code
// (categoryLabel below).
const BUILTIN_CATEGORY_LABELS: Record<string, string> = {
  joining: "Joining",
  trial: "Trial",
  exit: "Exit / Relieving",
  outreach: "Cold Outreach",
  candidate: "Candidate",
  verification: "Verification Documents",
  other: "Other",
};

function categoryLabel(code: string): string {
  if (BUILTIN_CATEGORY_LABELS[code]) return BUILTIN_CATEGORY_LABELS[code];
  // Title-case the code: "performance_review" → "Performance Review"
  return code
    .split(/[_-]+/)
    .filter(Boolean)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}

// Slugify a free-form category name the admin typed: "Performance
// Review" → "performance_review". Strips anything outside [a-z0-9_-]
// to match the backend's validation regex.
function slugifyCategory(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

// SMS dropped 2026-06-03 — Divya / Shashank send HR templates
// exclusively over WhatsApp + Email; SMS rendering is short, doesn't
// support attachments, and was never used in practice. Backend
// changeset still accepts "sms" so any legacy templates keep
// working; we just stop offering it as a new choice.
const CHANNELS = [
  ["any", "Any channel"],
  ["whatsapp", "WhatsApp"],
  ["email", "Email"],
] as const;

// True for lines whose first visible glyph is a "section marker"
// emoji (✅ 🔥 📌 ⚠️ ❌ ✔️ ✨ 📋 ⭐ 🚀 🟢 🔴 🟡 🔵). These are the
// natural section headings in HR templates ("✅ 1. Personal
// Identification") — both the live preview and the PDF render them
// bold so the document structure reads at a glance.
function isSectionHeading(line: string): boolean {
  // Strip leading whitespace once, then look at the first chars.
  const s = line.replace(/^\s+/, "");
  if (!s) return false;
  return /^(?:✅|✔️|🔥|📌|⚠️|❌|✨|📋|⭐|🚀|🟢|🔴|🟡|🔵)/u.test(s);
}

function renderMerge(body: string, merge: Record<string, unknown>): string {
  return body.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (match, path) => {
    const parts = (path as string).split(".");
    let cur: unknown = merge;
    for (const p of parts) {
      if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) {
        cur = (cur as Record<string, unknown>)[p];
      } else {
        return match;
      }
    }
    return String(cur ?? match);
  });
}

export default function TemplateEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const isNew = id === "new";

  const { me, loading } = useAuth();
  const { confirm, prompt } = useDialog();
  const router = useRouter();
  const canManage =
    me?.role === "owner" || me?.role === "admin" || me?.role === "hr";

  const [form, setForm] = useState({
    code: "",
    title: "",
    // Two-level: every template belongs to a `team` (top-level
    // bucket like Kitchen Team / Tech) AND a `category` (sub-bucket
    // like Joining / Trial / Exit). Both are free-form strings the
    // admin can create via the "+ New …" affordance below each
    // dropdown. Default `team` to "" for new templates so the
    // sequential prompt fires — "pick a team, THEN a sub-category".
    // For existing templates the load effect overwrites both fields
    // with the saved row values, so this only affects /new.
    team: "" as string,
    category: "joining" as string,
    channel: "any" as string,
    body: "",
    active: true,
  });
  const [loadingTemplate, setLoadingTemplate] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  // Categories shown in the dropdown — loaded from /admin/templates
  // meta on mount so any custom categories the company has created
  // appear here. Falls back to the 7 built-in keys until the fetch
  // resolves so the dropdown is never empty.
  const [categories, setCategories] = useState<string[]>(
    Object.keys(BUILTIN_CATEGORY_LABELS),
  );
  // Teams dropdown — same loader pattern as categories. Seeded with
  // the two defaults (Kitchen Team / Tech) until the fetch returns.
  const [teams, setTeams] = useState<string[]>(["kitchen_team", "tech"]);
  // "+ New category" / "+ New team" inline editor state. When true,
  // the dropdown hides and we show a text input + Save button.
  // Adding a value simply appends to local state and sets form.X —
  // backend doesn't need a separate "create category/team" endpoint
  // because both are stored as free-form strings on the template
  // itself.
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryDraft, setNewCategoryDraft] = useState("");
  const [addingTeam, setAddingTeam] = useState(false);
  const [newTeamDraft, setNewTeamDraft] = useState("");
  // Attachment is its own piece of state — fully separate from the
  // `form` map because uploads commit immediately (no need to wait
  // for the user to hit Save). null = no attachment.
  const [attachment, setAttachment] = useState<AttachmentMeta | null>(null);
  const [attachmentBusy, setAttachmentBusy] = useState<"idle" | "uploading" | "removing">("idle");
  const [attachmentErr, setAttachmentErr] = useState<string | null>(null);
  // One-shot "Saved ✓" or "Removed ✓" confirmation. Cleared after a
  // few seconds — feedback that the file actually landed on the server
  // (the form's own savedMsg refers to template TEXT changes only,
  // attachment upload is a separate POST). Added 2026-06-04.
  const [attachmentMsg, setAttachmentMsg] = useState<string | null>(null);
  // In-app PDF/image viewer toggle — opens a full-screen modal so the
  // admin can read the attached file without downloading it. DOCs
  // can't be previewed inline (no native browser support) so we hide
  // the button for them and they download.
  const [viewerOpen, setViewerOpen] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!canManage) router.replace("/dashboard");
  }, [loading, canManage, router]);

  // Fetch the full team + category list (built-ins + any custom
  // values this tenant has created) so the dropdowns match what's
  // already in use. /admin/templates index returns these in
  // meta.teams and meta.categories.
  useEffect(() => {
    if (!canManage) return;
    void (async () => {
      try {
        const r = await api<{ meta?: { teams?: string[]; categories?: string[] } }>(
          "/admin/templates",
        );
        if (r.meta?.categories?.length) {
          const builtins = Object.keys(BUILTIN_CATEGORY_LABELS);
          const merged = Array.from(new Set([...builtins, ...r.meta.categories]));
          merged.sort();
          setCategories(merged);
        }
        if (r.meta?.teams?.length) {
          const merged = Array.from(new Set(["kitchen_team", "tech", ...r.meta.teams]));
          merged.sort();
          setTeams(merged);
        }
      } catch {
        // Non-fatal — fall back to the seeded defaults.
      }
    })();
  }, [canManage]);

  function commitNewTeam() {
    const slug = slugifyCategory(newTeamDraft);
    if (!slug) {
      setAddingTeam(false);
      setNewTeamDraft("");
      return;
    }
    setTeams((prev) => {
      if (prev.includes(slug)) return prev;
      return [...prev, slug].sort();
    });
    setForm((f) => ({ ...f, team: slug }));
    setAddingTeam(false);
    setNewTeamDraft("");
  }

  function commitNewCategory() {
    const slug = slugifyCategory(newCategoryDraft);
    if (!slug) {
      setAddingCategory(false);
      setNewCategoryDraft("");
      return;
    }
    setCategories((prev) => {
      if (prev.includes(slug)) return prev;
      return [...prev, slug].sort();
    });
    setForm((f) => ({ ...f, category: slug }));
    setAddingCategory(false);
    setNewCategoryDraft("");
  }

  useEffect(() => {
    if (isNew || !canManage) return;
    void (async () => {
      try {
        const r = await api<{ data: Template }>(`/admin/templates/${id}`);
        setForm({
          code: r.data.code,
          title: r.data.title,
          team: r.data.team || "kitchen_team",
          category: r.data.category,
          channel: r.data.channel,
          body: r.data.body,
          active: r.data.active,
        });
        if (r.data.attachment_path && r.data.attachment_filename) {
          setAttachment({
            path: r.data.attachment_path,
            filename: r.data.attachment_filename,
            mime: r.data.attachment_mime || "application/octet-stream",
            size_bytes: r.data.attachment_size_bytes || 0,
          });
        } else {
          setAttachment(null);
        }
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Could not load template");
      } finally {
        setLoadingTemplate(false);
      }
    })();
  }, [id, isNew, canManage]);

  async function uploadAttachment(file: File) {
    setAttachmentErr(null);
    if (isNew) {
      setAttachmentErr("Save the template first, then attach a file.");
      return;
    }
    // Client-side guards (server enforces too).
    const MAX_BYTES = 10 * 1024 * 1024;
    if (file.size > MAX_BYTES) {
      setAttachmentErr("File is over 10 MB — please use a smaller copy.");
      return;
    }
    // Block DOCX/DOC up front so admins get instant feedback instead
    // of the server's 400 response. Same allow-list as the backend's
    // @allowed_attachment_mimes (PDF + images). DOCX dropped 2026-06-04
    // because the always-PDF download pipeline uses jsPDF, which can
    // render text + images into a PDF but cannot parse Word.
    const ALLOWED = new Set([
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
    ]);
    const mime = file.type || "";
    if (!ALLOWED.has(mime)) {
      setAttachmentErr(
        "Only PDF and image files (JPG / PNG / WEBP) are accepted. " +
          "If this is a DOCX, open it in Word and Save As PDF first, then upload that.",
      );
      return;
    }
    setAttachmentBusy("uploading");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await api<{ data: Template }>(`/admin/templates/${id}/attachment`, {
        method: "POST",
        body: fd,
      });
      if (r.data.attachment_path && r.data.attachment_filename) {
        setAttachment({
          path: r.data.attachment_path,
          filename: r.data.attachment_filename,
          mime: r.data.attachment_mime || file.type || "application/octet-stream",
          size_bytes: r.data.attachment_size_bytes || file.size,
        });
        setAttachmentMsg(`Saved — "${r.data.attachment_filename}" is attached to this template.`);
        setTimeout(() => setAttachmentMsg(null), 4000);
      }
    } catch (e) {
      setAttachmentErr(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setAttachmentBusy("idle");
    }
  }

  /** Always-PDF download. Three cases:
   *
   *  1. Original is already a PDF → fetch + save with .pdf filename.
   *  2. Original is an image → fetch, wrap in a single-page jsPDF
   *     (one image per page, scaled to fit A4 with a 24-pt margin),
   *     save as <filename>.pdf.
   *  3. Original is anything else (legacy DOCX uploaded before we
   *     tightened the whitelist) → fall back to streaming the raw
   *     file because we have no way to convert without server-side
   *     LibreOffice (which we explicitly opted out of).
   *
   *  jsPDF approach copied verbatim from the task-manager codebase's
   *  PDF_GENERATION_HOWTO — same package, same import-on-demand
   *  pattern. Added 2026-06-04 per Himanshu's "always PDF" ask.
   *
   *  Named `downloadAttachmentAsPdf` to avoid collision with the
   *  existing `downloadAsPdf` (which exports the rendered template
   *  body — totally separate feature).
   */
  async function downloadAttachmentAsPdf(att: AttachmentMeta) {
    setAttachmentErr(null);
    try {
      const baseName = att.filename.replace(/\.[^.]+$/, "") || "attachment";
      const pdfName = `${baseName}.pdf`;

      if (att.mime === "application/pdf") {
        // Already a PDF — just trigger a download with the same
        // filename. Using an anchor + click() keeps the request
        // cookied (browser sends our auth cookie automatically).
        const a = document.createElement("a");
        a.href = att.path;
        a.download = pdfName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }

      if (att.mime.startsWith("image/")) {
        const { jsPDF } = await import("jspdf");
        // Load image into a data URL so jsPDF.addImage gets it
        // regardless of CORS quirks on the upload host.
        const res = await fetch(att.path, { credentials: "include" });
        if (!res.ok) throw new Error("Could not fetch image for conversion.");
        const blob = await res.blob();
        const dataUrl: string = await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(String(fr.result));
          fr.onerror = () => reject(new Error("Image read failed."));
          fr.readAsDataURL(blob);
        });

        // Measure the image so we can pick portrait vs landscape and
        // scale-to-fit with a uniform margin.
        const dims = await new Promise<{ w: number; h: number }>(
          (resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
            img.onerror = () => reject(new Error("Image decode failed."));
            img.src = dataUrl;
          },
        );

        const orientation = dims.w > dims.h ? "landscape" : "portrait";
        const pdf = new jsPDF({ unit: "pt", format: "a4", orientation });
        const pageW = pdf.internal.pageSize.getWidth();
        const pageH = pdf.internal.pageSize.getHeight();
        const margin = 24;
        const maxW = pageW - margin * 2;
        const maxH = pageH - margin * 2;
        const scale = Math.min(maxW / dims.w, maxH / dims.h);
        const drawW = dims.w * scale;
        const drawH = dims.h * scale;
        const x = (pageW - drawW) / 2;
        const y = (pageH - drawH) / 2;

        const format =
          att.mime === "image/png"
            ? "PNG"
            : att.mime === "image/webp"
              ? "WEBP"
              : "JPEG";
        pdf.addImage(dataUrl, format, x, y, drawW, drawH, undefined, "FAST");
        pdf.save(pdfName);
        return;
      }

      // DOCX / DOC — parse with mammoth in the browser, render as
      // a multi-page PDF via jsPDF. Mammoth gives us plain text
      // (also offers HTML, but we keep it simple — plain text
      // covers job descriptions, offer letters, etc., which is
      // the realistic content). Formatting fidelity is "readable
      // monospace-ish prose"; the admin who needs pixel-perfect
      // typography can re-upload the source as PDF and we'll
      // stream that without any conversion. Added 2026-06-04.
      const isDocx =
        att.mime ===
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
        att.mime === "application/msword" ||
        /\.docx?$/i.test(att.filename);

      if (isDocx) {
        // Convert DOCX → HTML (preserves headings, bold, italics,
        // lists, tables, embedded images as base64) → snapshot via
        // html2canvas → embed canvas as a single image inside a
        // content-height jsPDF. Same pipeline as the existing
        // template-body export in this file, just sourced from the
        // mammoth HTML instead of the live preview DOM. Preserves
        // formatting that extractRawText was throwing away. Added
        // 2026-06-04.
        const [{ jsPDF }, html2canvasMod, mammothMod] = await Promise.all([
          import("jspdf"),
          import("html2canvas"),
          import("mammoth/mammoth.browser"),
        ]);
        const html2canvas = (html2canvasMod as unknown as { default: typeof import("html2canvas")["default"] }).default;
        const mammoth =
          (mammothMod as unknown as { default?: typeof mammothMod }).default ||
          mammothMod;

        const res = await fetch(att.path, { credentials: "include" });
        if (!res.ok) throw new Error("Could not fetch the document for conversion.");
        const buf = await res.arrayBuffer();
        const { value: html } = await (
          mammoth as unknown as {
            convertToHtml: (opts: { arrayBuffer: ArrayBuffer }) => Promise<{
              value: string;
            }>;
          }
        ).convertToHtml({ arrayBuffer: buf });

        // Off-screen container, styled like an A4 page so the
        // html2canvas snapshot looks the same as printing in Word.
        // Width matches A4-at-96-dpi (794 px); jsPDF will scale to
        // 210 mm and we'll compute the matching height from the
        // canvas aspect ratio so the PDF page exactly fits the
        // content (no trailing blank space).
        const stage = document.createElement("div");
        stage.style.position = "fixed";
        stage.style.left = "-99999px";
        stage.style.top = "0";
        stage.style.width = "794px";
        stage.style.padding = "48px";
        stage.style.background = "#ffffff";
        stage.style.color = "#1a1a1a";
        stage.style.fontFamily = "Helvetica, Arial, sans-serif";
        stage.style.fontSize = "13px";
        stage.style.lineHeight = "1.5";
        stage.style.overflow = "hidden";
        // Mammoth's HTML is minimal: <p>, <h1>-<h6>, <strong>, <em>,
        // <ul>/<ol>/<li>, <table>/<tr>/<td>, <a>, <img> (base64).
        // We add a small style block so tables + lists actually
        // look like tables + lists in the snapshot (mammoth doesn't
        // emit borders by default).
        stage.innerHTML = `
          <style>
            h1, h2, h3, h4, h5, h6 { margin: 0 0 8px; line-height: 1.25; }
            h1 { font-size: 22px; font-weight: 700; }
            h2 { font-size: 18px; font-weight: 700; }
            h3 { font-size: 15px; font-weight: 700; }
            p { margin: 0 0 10px; }
            ul, ol { margin: 0 0 10px 24px; padding: 0; }
            li { margin-bottom: 4px; }
            strong, b { font-weight: 700; }
            em, i { font-style: italic; }
            table { border-collapse: collapse; margin: 10px 0; width: 100%; }
            td, th { border: 1px solid #c5c5c5; padding: 6px 8px; vertical-align: top; }
            th { background: #f5f5f5; font-weight: 600; }
            a { color: #1d4ed8; text-decoration: underline; }
            img { max-width: 100%; height: auto; }
          </style>
          <h2 style="margin-bottom:18px;">${baseName
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")}</h2>
          ${html || "<p style='color:#999'>(empty document)</p>"}
        `;
        document.body.appendChild(stage);

        try {
          const canvas = await html2canvas(stage, {
            scale: 2,
            useCORS: true,
            backgroundColor: "#ffffff",
            logging: false,
          });

          const pdfWidthMm = 210;
          const pdfHeightMm = (canvas.height * pdfWidthMm) / canvas.width;
          const orientation = pdfHeightMm >= pdfWidthMm ? "portrait" : "landscape";
          const pdf = new jsPDF({
            unit: "mm",
            format: [pdfWidthMm, pdfHeightMm],
            orientation,
            compress: true,
          });
          pdf.addImage(
            canvas.toDataURL("image/jpeg", 0.95),
            "JPEG",
            0,
            0,
            pdfWidthMm,
            pdfHeightMm,
          );
          pdf.save(pdfName);
        } finally {
          document.body.removeChild(stage);
        }

        setAttachmentMsg(
          "Converted from DOCX to PDF with formatting preserved (headings, bold, lists, tables).",
        );
        setTimeout(() => setAttachmentMsg(null), 6000);
        return;
      }

      // Unknown MIME — fall back to original file stream so admin
      // can at least save it locally.
      const a = document.createElement("a");
      a.href = att.path;
      a.download = att.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setAttachmentMsg(
        "Unsupported format for PDF conversion — downloaded as the original.",
      );
      setTimeout(() => setAttachmentMsg(null), 6000);
    } catch (e) {
      setAttachmentErr(e instanceof Error ? e.message : "PDF download failed");
    }
  }

  async function removeAttachment() {
    if (!attachment) return;
    if (
      !(await confirm({
        title: `Remove "${attachment.filename}" from this template?`,
        tone: "danger",
        confirmLabel: "Remove",
      }))
    )
      return;
    setAttachmentErr(null);
    setAttachmentBusy("removing");
    try {
      await api(`/admin/templates/${id}/attachment`, { method: "DELETE" });
      setAttachment(null);
      setAttachmentMsg("Removed.");
      setTimeout(() => setAttachmentMsg(null), 3000);
    } catch (e) {
      setAttachmentErr(e instanceof Error ? e.message : "Remove failed");
    } finally {
      setAttachmentBusy("idle");
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setSavedMsg(null);

    if (!form.title.trim() || !form.body.trim() || !form.code.trim()) {
      setErr("Code, title, and body are required.");
      return;
    }
    if (!form.team || !form.team.trim()) {
      setErr("Pick a team (Kitchen Team / Tech / +New) before saving.");
      return;
    }

    setSaving(true);
    try {
      if (isNew) {
        const r = await api<{ data: Template }>("/admin/templates", {
          method: "POST",
          body: form,
        });
        router.replace(`/admin/templates/${r.data.id}`);
        setSavedMsg("Template created.");
      } else {
        await api(`/admin/templates/${id}`, { method: "PATCH", body: form });
        setSavedMsg("Saved.");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (isNew) return;
    if (
      !(await confirm({
        title: `Delete "${form.title}"?`,
        body: "This can't be undone.",
        tone: "danger",
      }))
    )
      return;
    try {
      await api(`/admin/templates/${id}`, { method: "DELETE" });
      router.replace("/admin/templates");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not delete");
    }
  }

  if (loading || !canManage) {
    return (
      <div className="space-y-3">
        <SkeletonRows rows={8} />
      </div>
    );
  }

  if (loadingTemplate) {
    return (
      <div className="space-y-3">
        <SkeletonRows rows={8} />
      </div>
    );
  }

  const rendered = renderMerge(form.body, SAMPLE_MERGE);
  const unresolvedPlaceholders = [
    ...rendered.matchAll(/\{\{[^}]+\}\}/g),
  ].map((m) => m[0]);

  async function copyToClipboard() {
    try {
      await navigator.clipboard.writeText(rendered);
      setSavedMsg("Copied to clipboard.");
      setTimeout(() => setSavedMsg(null), 2000);
    } catch {
      setErr("Could not copy. Select the preview text and Ctrl+C instead.");
    }
  }

  // Render the polished template HTML to a hidden DOM node and run
  // jsPDF on it — gives a direct PDF download with the user-picked
  // filename, no print dialog. Layout is fixed A4 portrait with:
  //   * Top of every page  : Amigo logo + AMIGO SOFTCOM LLP + uppercase
  //                          template title
  //   * Middle             : paginated body content
  //   * Bottom of every page: registered address + LLP ID footer
  // Matches the format Himanshu provided as the Commis offer letter
  // PDF (header/footer repeating on each page).
  async function downloadAsPdf() {
    const safeBase = (form.title || "Template")
      .replace(/[^a-zA-Z0-9 _.-]/g, "_")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "");
    const suggested = `${safeBase || "Template"}.pdf`;

    const chosen = await prompt({
      title: "Download PDF",
      label: "Save PDF as (you can rename before saving)",
      defaultValue: suggested,
      confirmLabel: "Download",
      required: true,
    });
    if (!chosen) return; // user cancelled

    const filename = chosen.toLowerCase().endsWith(".pdf") ? chosen : `${chosen}.pdf`;
    const escapedTitle = (form.title || "Template")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    function escapeHtml(s: string) {
      return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }

    // Strip BOTH the leading "AMIGO SOFTCOM LLP / EMPLOYMENT OFFER
    // LETTER" header lines AND the trailing "Registered Address: …
    // LLP Identification Number: …" footer block if the admin copied
    // them in from the source DOCX. The PDF header + footer now
    // render those same lines on every page, so a body-level copy
    // would double up. [\s\S] instead of `s` flag because the
    // project's tsconfig target is below es2018.
    let cleanedBody = rendered
      .replace(
        /\n*Registered Address:[\s\S]*?(LLP Identification Number:[^\n]*)/g,
        "",
      )
      .trimEnd();
    // Strip a leading "AMIGO SOFTCOM LLP\nEMPLOYMENT … LETTER\n"
    // pair if it's the very first thing in the body. (Title-case
    // variants tolerated.) Multiple permissive variants because admins
    // copy-paste differently.
    cleanedBody = cleanedBody
      .replace(
        /^\s*AMIGO\s+SOFTCOM\s+LLP[^\n]*\n[^\n]*(?:OFFER LETTER|LETTER|AGREEMENT)[^\n]*\n+/i,
        "",
      )
      .replace(/^\s*AMIGO\s+SOFTCOM\s+LLP\s*\n+/i, "")
      .replace(/^\s*[A-Z][A-Z &]*(?:OFFER LETTER|LETTER|AGREEMENT)\s*\n+/i, "");

    // Convert the rendered body into a list of styled HTML CHUNKS.
    // Each chunk is one logical element (heading, bullet, paragraph,
    // signature line, etc.). We keep them as discrete divs so the
    // pagination loop further down can slice the body at chunk
    // boundaries instead of cutting mid-paragraph.
    //
    // Detection rules, in priority order:
    //   * blank line          → spacer
    //   * "— — —" / "---"     → horizontal rule
    //   * "1. Title:" prefix  → numbered item (bold prefix)
    //   * "a) something"      → alpha-letter item (bold prefix)
    //   * "- " / "• " prefix  → bullet
    //   * line ends with ":"  → section heading (bold + margin top)
    //   * line is "Sincerely,"or matches signature → signature line
    //   * line is "Hi <name>" → salutation (slightly bigger)
    //   * else                → paragraph
    // Data attributes used by the pagination loop further down:
    //   data-pdf-keep-with-next="1"  → this element binds to the next
    //     one and the two must NOT split across a page boundary
    //     (section heading + its first paragraph, "Sincerely," + name,
    //     etc.). Without this, headings orphan at the bottom of a page.
    //   data-pdf-keep-start="1"  → this element AND every element
    //     after it (until end of body) is one non-breakable group.
    //     Used on the divider before the acceptance block, "I have
    //     read and accepted…", and "Employee:" — whichever appears
    //     first in the body becomes the anchor.
    function buildChunk(raw: string): string {
      const trimmed = raw.trim();
      if (trimmed === "") return '<div style="height:6px;"></div>';

      if (/^[—\-_]{3,}(?:\s*[—\-_]+)*$/.test(trimmed)) {
        return '<hr data-pdf-keep-start="1" style="border:0;border-top:1px solid #cbd5e1;margin:16px 0 12px 0;">';
      }

      const numMatch = trimmed.match(/^(\d+\.)\s+([^:.\n]{2,80}:)\s*(.*)$/);
      if (numMatch) {
        const [, num, title, rest] = numMatch;
        return `<div data-pdf-keep-with-next="1" style="margin:5px 0 3px 0;padding-left:20px;position:relative;color:#334155;line-height:1.55;"><span style="position:absolute;left:0;color:#0f172a;font-weight:700;">${escapeHtml(num)}</span><span style="font-weight:700;color:#0f172a;">${escapeHtml(title)}</span>${rest ? " " + escapeHtml(rest) : ""}</div>`;
      }

      const alphaMatch = trimmed.match(/^([a-z]\))\s+(.+)$/);
      if (alphaMatch) {
        const [, letter, rest] = alphaMatch;
        return `<div style="margin:3px 0 3px 6px;padding-left:22px;position:relative;color:#334155;line-height:1.55;"><span style="position:absolute;left:4px;color:#1e293b;font-weight:600;">${escapeHtml(letter)}</span><span>${escapeHtml(rest)}</span></div>`;
      }

      if (/^[-•]\s/.test(trimmed)) {
        const stripped = trimmed.replace(/^[-•]\s+/, "");
        return `<div style="margin:2px 0 2px 8px;padding:0 0 0 20px;position:relative;color:#334155;line-height:1.55;"><span style="position:absolute;left:6px;top:0px;color:#4f46e5;font-weight:700;">•</span><span>${escapeHtml(stripped)}</span></div>`;
      }

      // "Employee:" — anchor the acceptance form. Checked BEFORE the
      // generic section-heading rule so it doesn't fall through.
      if (/^Employee:\s*$/.test(trimmed)) {
        return `<div data-pdf-keep-start="1" data-pdf-keep-with-next="1" style="font-weight:700;color:#0f172a;margin-top:10px;margin-bottom:4px;font-size:13px;">${escapeHtml(trimmed)}</div>`;
      }
      // Acceptance form rows — render the trailing underscores as an
      // actual horizontal rule under the label for a cleaner look.
      const formMatch = trimmed.match(/^(Sign|Name|Date):\s*[_\s]*$/);
      if (formMatch) {
        const [, label] = formMatch;
        return `<div data-pdf-keep-with-next="1" style="display:flex;align-items:baseline;gap:8px;margin:6px 0;color:#334155;font-size:12.5px;"><span style="min-width:42px;color:#475569;">${escapeHtml(label)}:</span><span style="flex:1;border-bottom:1px solid #94a3b8;height:14px;"></span></div>`;
      }
      // "I have read and accepted this offer." — also anchor here in
      // case the body has no divider.
      if (/^I have read and accepted this offer\.?$/i.test(trimmed)) {
        return `<div data-pdf-keep-start="1" data-pdf-keep-with-next="1" style="font-weight:600;color:#0f172a;margin-top:12px;margin-bottom:6px;font-size:13px;">${escapeHtml(trimmed)}</div>`;
      }

      // Section heading — bind to following content so it never
      // orphans at the bottom of a page.
      if (
        trimmed.length <= 60 &&
        /:\s*$/.test(trimmed) &&
        !/[.!?]/.test(trimmed.slice(0, -1)) &&
        /^[A-Z]/.test(trimmed)
      ) {
        return `<div data-pdf-keep-with-next="1" style="font-weight:700;font-size:13.5px;color:#0f172a;letter-spacing:0.1px;margin-top:14px;margin-bottom:5px;">${escapeHtml(trimmed)}</div>`;
      }

      // "Sincerely," — opens the signature block. Bind to next so
      // the name doesn't get pushed onto a different page.
      if (/^Sincerely,?\s*$/i.test(trimmed)) {
        return `<div data-pdf-keep-with-next="1" style="margin-top:18px;margin-bottom:2px;color:#334155;">${escapeHtml(trimmed)}</div>`;
      }
      // Signatory name — also bind to following title/company.
      if (/^(Divya Jain|Shashank|Om)\s*$/.test(trimmed)) {
        return `<div data-pdf-keep-with-next="1" style="font-weight:700;color:#0f172a;margin:2px 0 0 0;font-size:13px;">${escapeHtml(trimmed)}</div>`;
      }
      // Title under the name — bind to company line.
      if (/^(Director|Founder|Co-Founder|HR|Manager)\s*$/.test(trimmed)) {
        return `<div data-pdf-keep-with-next="1" style="color:#475569;font-size:11.5px;margin:0;">${escapeHtml(trimmed)}</div>`;
      }
      // Company line after the title.
      if (/^AMIGO SOFTCOM LLP\s*$/.test(trimmed)) {
        return `<div style="color:#475569;font-size:11.5px;margin:0 0 4px 0;">${escapeHtml(trimmed)}</div>`;
      }

      // Salutation — "Hi <Name>," — bind to first body paragraph.
      if (/^Hi\s+\S/.test(trimmed) && trimmed.length < 60) {
        return `<div data-pdf-keep-with-next="1" style="font-size:13.5px;color:#1e293b;margin-top:4px;margin-bottom:6px;">${escapeHtml(trimmed)}</div>`;
      }

      // Plain paragraph
      return `<div style="color:#334155;margin:4px 0;line-height:1.6;">${escapeHtml(raw)}</div>`;
    }

    const bodyChunks = cleanedBody.split("\n").map(buildChunk);
    const bodyHtml = bodyChunks.join("\n");

    // Page geometry (A4 portrait, mm)
    const PAGE_W_MM = 210;
    const PAGE_H_MM = 297;

    // Render the three regions into off-screen DOM nodes at a fixed
    // pixel width matching A4 portrait scaled to a comfortable
    // capture width. 780 px ≈ 210 mm at our standard density.
    const RENDER_W_PX = 780;

    // Inline SVG logo — guarantees consistent rendering regardless
    // of which fonts the browser has installed. Cursive system fonts
    // (Lucida Handwriting / Brush Script MT) aren't available on
    // every machine, so the wordmark was overflowing the black box
    // when html2canvas captured it. SVG with a viewBox + safe serif
    // italic always fits and looks crisp.
    const logoSvg = `
<svg viewBox="0 0 100 100" width="72" height="72" xmlns="http://www.w3.org/2000/svg" style="display:block;flex-shrink:0;">
  <defs>
    <linearGradient id="amigoBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1e293b"/>
      <stop offset="100%" stop-color="#020617"/>
    </linearGradient>
  </defs>
  <rect width="100" height="100" rx="20" fill="url(#amigoBg)"/>
  <text x="50" y="63"
        font-family="Georgia, 'Times New Roman', 'Liberation Serif', serif"
        font-style="italic"
        font-weight="500"
        font-size="30"
        fill="#ffffff"
        text-anchor="middle"
        letter-spacing="-0.6">amigo</text>
  <circle cx="50" cy="80" r="1.8" fill="#818cf8"/>
</svg>`;

    const headerHtml = `
<div id="amigo-pdf-header" style="
  width: ${RENDER_W_PX}px;
  background: #ffffff;
  padding: 20px 40px 18px 40px;
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  border-bottom: 2px solid #0f172a;
  display: flex;
  align-items: center;
  gap: 24px;
">
  ${logoSvg}
  <div style="flex: 1; text-align: center;">
    <div style="font-size: 25px; font-weight: 800; color: #0f172a; letter-spacing: 0.8px;">AMIGO SOFTCOM LLP</div>
    <div style="font-size: 11.5px; font-weight: 600; color: #475569; letter-spacing: 2px; margin-top: 6px;">${escapedTitle.toUpperCase()}</div>
  </div>
  <div style="width: 72px; flex-shrink: 0;"></div>
</div>`;

    const footerHtml = `
<div id="amigo-pdf-footer" style="
  width: ${RENDER_W_PX}px;
  background: #ffffff;
  padding: 12px 40px 14px 40px;
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  border-top: 1px solid #cbd5e1;
  text-align: center;
  color: #64748b;
  font-size: 10px;
  line-height: 1.6;
">
  <div style="margin-bottom:2px;">Registered Address: C1202 - Bestech Park View Spa, Sector 47, Gurgaon, Haryana, 122018</div>
  <div style="margin-bottom:2px;">Phone: +91 9910074373 &nbsp;&middot;&nbsp; Email: shashank@amigo.gg &nbsp;&middot;&nbsp; Website: https://amigo.gg/</div>
  <div style="color:#94a3b8;font-size:9.5px;">LLP Identification Number: AAY-3370</div>
</div>`;

    const bodyHtmlWrapped = `
<div id="amigo-pdf-body" style="
  width: ${RENDER_W_PX}px;
  background: #ffffff;
  padding: 22px 56px 22px 56px;
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  font-size: 12.5px;
  line-height: 1.6;
  color: #1e293b;
">
  ${bodyHtml}
</div>`;

    const container = document.createElement("div");
    container.style.position = "absolute";
    container.style.left = "-99999px";
    container.style.top = "0";
    container.style.width = `${RENDER_W_PX}px`;
    container.style.background = "#ffffff";
    container.innerHTML = headerHtml + bodyHtmlWrapped + footerHtml;
    document.body.appendChild(container);

    try {
      const [html2canvasMod, jsPDFMod] = await Promise.all([
        import("html2canvas"),
        import("jspdf"),
      ]);
      const html2canvas = (
        html2canvasMod as unknown as { default: (el: HTMLElement, opts?: Record<string, unknown>) => Promise<HTMLCanvasElement> }
      ).default;
      type JsPdfCtor = new (opts: Record<string, unknown>) => {
        addImage: (
          data: string,
          fmt: string,
          x: number,
          y: number,
          w: number,
          h: number,
        ) => void;
        addPage: () => void;
        save: (name: string) => void;
        setFontSize: (n: number) => void;
        setTextColor: (r: number, g?: number, b?: number) => void;
        setPage: (n: number) => void;
        text: (
          txt: string,
          x: number,
          y: number,
          opts?: { align?: string },
        ) => void;
      };
      const jsPDF = (jsPDFMod as unknown as { jsPDF: JsPdfCtor }).jsPDF;

      // Snapshot each region separately. The header + footer are
      // identical across every PDF page (drawn fresh per page); the
      // body is one tall canvas sliced into page-sized chunks.
      const opts = {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false,
      };
      const headerCanvas = await html2canvas(
        container.querySelector("#amigo-pdf-header") as HTMLElement,
        opts,
      );
      const bodyCanvas = await html2canvas(
        container.querySelector("#amigo-pdf-body") as HTMLElement,
        opts,
      );
      const footerCanvas = await html2canvas(
        container.querySelector("#amigo-pdf-footer") as HTMLElement,
        opts,
      );

      // Convert pixel heights to mm at the PDF's width scale.
      const headerHmm =
        (headerCanvas.height * PAGE_W_MM) / headerCanvas.width;
      const footerHmm =
        (footerCanvas.height * PAGE_W_MM) / footerCanvas.width;
      // Visual breathing room between header↔body and body↔footer on
      // EVERY page. Without this, body slices on pages 2+ sit flush
      // against the header (the body element's CSS top padding only
      // shows on page 1) and against the footer (rounding sometimes
      // pushes the last pixel of body into the footer area).
      const gapMm = 6;
      const bodyAreaMm = PAGE_H_MM - headerHmm - footerHmm - 2 * gapMm;

      // Pagination at ELEMENT BOUNDARIES so paragraphs never get
      // cut in half. We walk the rendered body's direct children
      // (one per chunk built above) and pack them into page-sized
      // groups whose combined heights fit in bodyAreaMm. Then we
      // slice the canvas at each group boundary in CSS-px space
      // (canvas.height/screen.height = scale).
      const bodyEl = container.querySelector(
        "#amigo-pdf-body",
      ) as HTMLElement;
      const bodyRect = bodyEl.getBoundingClientRect();
      const bodyPaddingTop = parseFloat(
        getComputedStyle(bodyEl).paddingTop || "0",
      );
      const bodyCssHeight = bodyEl.offsetHeight;
      // Canvas was rendered at scale=2, so canvas.height ≈ 2 ×
      // bodyEl.offsetHeight. Compute the px-per-mm in CANVAS space.
      const canvasPxPerMm = bodyCanvas.width / PAGE_W_MM;
      const maxPagePx = bodyAreaMm * canvasPxPerMm;
      // Conversion CSS-px → canvas-px (= scale of html2canvas)
      const cssToCanvas = bodyCanvas.height / bodyCssHeight;

      // Collect element bottom positions (in CANVAS px).
      const children = Array.from(bodyEl.children) as HTMLElement[];
      const childBottoms: number[] = [];
      for (const child of children) {
        const cr = child.getBoundingClientRect();
        const bottomCss = cr.bottom - bodyRect.top - bodyPaddingTop;
        childBottoms.push(Math.round(bottomCss * cssToCanvas));
      }
      // Always include the very end of the body canvas as the last
      // break, so the tail chunk renders.
      const tailBottom = childBottoms.length
        ? childBottoms[childBottoms.length - 1]
        : bodyCanvas.height;
      if (tailBottom < bodyCanvas.height) {
        childBottoms.push(bodyCanvas.height);
      }

      // Build "groups" — contiguous runs of children that must stay
      // together on one page. Two attributes drive this:
      //   data-pdf-keep-with-next="1"  → this child binds to the next
      //   data-pdf-keep-start="1"      → this child AND every later
      //                                  child are one group
      // Within a group only the LAST element's bottom is a valid
      // page-break point. If a group ends up larger than one page we
      // fall back to per-element bottoms inside it (otherwise nothing
      // would ever render).
      const groupBottoms: number[] = [];
      let groupStartIdx = 0;
      let inKeepStartRun = false;
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.dataset.pdfKeepStart === "1") inKeepStartRun = true;
        const bindsToNext = child.dataset.pdfKeepWithNext === "1";
        const isLastChild = i === children.length - 1;
        const groupEndsHere = (!bindsToNext && !inKeepStartRun) || isLastChild;
        if (!groupEndsHere) continue;

        const groupTop =
          groupStartIdx > 0 ? childBottoms[groupStartIdx - 1] : 0;
        const groupHeight = childBottoms[i] - groupTop;
        if (groupHeight > maxPagePx) {
          // Group taller than a page — give every child its own break
          // point so the loop can split it. This is a safety net for
          // pathological inputs; normal offer letters never trigger it.
          for (let j = groupStartIdx; j <= i; j++) {
            groupBottoms.push(childBottoms[j]);
          }
        } else {
          groupBottoms.push(childBottoms[i]);
        }
        groupStartIdx = i + 1;
      }
      // Ensure the canvas tail is represented (so we render the
      // padding-bottom of the body element).
      const lastGroupBottom = groupBottoms.length
        ? groupBottoms[groupBottoms.length - 1]
        : 0;
      if (lastGroupBottom < bodyCanvas.height) {
        groupBottoms.push(bodyCanvas.height);
      }

      // Pack group bottoms into pages. Each page is [startPx, endPx).
      const pageRanges: Array<[number, number]> = [];
      let pageStart = 0;
      let lastFitting = 0;
      for (let i = 0; i < groupBottoms.length; i++) {
        const bottom = groupBottoms[i];
        if (bottom - pageStart > maxPagePx) {
          if (lastFitting > pageStart) {
            pageRanges.push([pageStart, lastFitting]);
            pageStart = lastFitting;
            lastFitting = bottom;
          } else {
            // Single group taller than a page — force-split it.
            pageRanges.push([pageStart, pageStart + Math.floor(maxPagePx)]);
            pageStart = pageStart + Math.floor(maxPagePx);
            lastFitting = bottom;
          }
        } else {
          lastFitting = bottom;
        }
      }
      if (pageStart < bodyCanvas.height) {
        pageRanges.push([pageStart, bodyCanvas.height]);
      }

      const pdf = new jsPDF({
        unit: "mm",
        format: "a4",
        orientation: "portrait",
        compress: true,
      });

      const headerJpg = headerCanvas.toDataURL("image/jpeg", 0.95);
      const footerJpg = footerCanvas.toDataURL("image/jpeg", 0.95);

      for (let i = 0; i < pageRanges.length; i++) {
        const [startY, endY] = pageRanges[i];
        const sliceH = endY - startY;
        if (i > 0) pdf.addPage();

        // Header at the top of every page
        pdf.addImage(headerJpg, "JPEG", 0, 0, PAGE_W_MM, headerHmm);

        if (sliceH > 0) {
          const sliceCanvas = document.createElement("canvas");
          sliceCanvas.width = bodyCanvas.width;
          sliceCanvas.height = sliceH;
          const ctx = sliceCanvas.getContext("2d");
          if (ctx) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
            ctx.drawImage(
              bodyCanvas,
              0,
              startY,
              bodyCanvas.width,
              sliceH,
              0,
              0,
              bodyCanvas.width,
              sliceH,
            );
          }
          const sliceHmm = (sliceH * PAGE_W_MM) / bodyCanvas.width;
          pdf.addImage(
            sliceCanvas.toDataURL("image/jpeg", 0.95),
            "JPEG",
            0,
            headerHmm + gapMm,
            PAGE_W_MM,
            sliceHmm,
          );
        }

        // Footer hugging the bottom of every page
        pdf.addImage(
          footerJpg,
          "JPEG",
          0,
          PAGE_H_MM - footerHmm,
          PAGE_W_MM,
          footerHmm,
        );
      }

      // Page numbers — added after the loop so we know the total
      // page count. Tucked just above the footer's top border.
      const totalPages = pageRanges.length;
      if (totalPages > 1) {
        pdf.setFontSize(8);
        pdf.setTextColor(100, 116, 139); // slate-500
        for (let p = 1; p <= totalPages; p++) {
          pdf.setPage(p);
          pdf.text(
            `Page ${p} of ${totalPages}`,
            PAGE_W_MM - 10,
            PAGE_H_MM - footerHmm - 2,
            { align: "right" },
          );
        }
      }

      pdf.save(filename);

      setSavedMsg(`Downloaded ${filename}`);
      setTimeout(() => setSavedMsg(null), 2500);
    } catch (e) {
      setErr(
        "Could not generate PDF: " +
          (e instanceof Error ? e.message : "unknown error"),
      );
    } finally {
      document.body.removeChild(container);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={isNew ? "New HR Template" : `${form.title || "Edit template"}`}
        subtitle={
          isNew
            ? "Reusable message — onboarding, trial invite, cold outreach, etc. Use {{employee.name}}-style placeholders that get filled in at send time."
            : "Edit the body, save, and the next send picks up the new copy."
        }
      />

      <div className="flex items-center justify-between gap-2">
        <Link
          href="/admin/templates"
          className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} /> Back to templates
        </Link>
        {!isNew && (
          <button
            type="button"
            onClick={remove}
            className="text-xs text-rose-600 dark:text-rose-400 hover:underline"
          >
            Delete template
          </button>
        )}
      </div>

      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
          {err}
        </div>
      )}

      {savedMsg && (
        <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
          <Check className="h-3.5 w-3.5" strokeWidth={2} /> {savedMsg}
        </div>
      )}

      <form onSubmit={save} className="grid gap-5 lg:grid-cols-2">
        {/* Left column — form fields */}
        <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Template details
          </div>

          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Title *
            </span>
            <input
              type="text"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Joining Shift Timings"
              className={inputCls + " mt-1"}
              required
            />
          </label>

          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Code *
            </span>
            <input
              type="text"
              value={form.code}
              onChange={(e) =>
                setForm({
                  ...form,
                  code: e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9_]/g, "_"),
                })
              }
              placeholder="joining_shift_timings"
              className={inputCls + " mt-1 font-mono"}
              required
              disabled={!isNew}
              title={
                isNew
                  ? "Lowercase letters / numbers / underscores. Used by the backend to reference this template."
                  : "Code can't be changed after creation."
              }
            />
            <span className="mt-0.5 block text-[10px] text-slate-500">
              {isNew
                ? "Lowercase letters / numbers / underscores. Code can't be changed later."
                : "Code is permanent."}
            </span>
          </label>

          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Team *
            </span>
            {addingTeam ? (
              <div className="mt-1 flex items-center gap-1">
                <input
                  autoFocus
                  type="text"
                  value={newTeamDraft}
                  onChange={(e) => setNewTeamDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitNewTeam();
                    } else if (e.key === "Escape") {
                      setAddingTeam(false);
                      setNewTeamDraft("");
                    }
                  }}
                  placeholder="e.g. Tech, Marketing, Ops"
                  className={inputCls + " flex-1"}
                />
                <button
                  type="button"
                  onClick={commitNewTeam}
                  className="rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingTeam(false);
                    setNewTeamDraft("");
                  }}
                  className="rounded-md border border-slate-300 dark:border-slate-700 px-2 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              </div>
            ) : (
              <select
                value={form.team}
                onChange={(e) => {
                  if (e.target.value === "__new__") {
                    setAddingTeam(true);
                    return;
                  }
                  setForm({ ...form, team: e.target.value });
                }}
                className={inputCls + " mt-1"}
                required
              >
                <option value="" disabled>
                  — Pick a team —
                </option>
                {Array.from(new Set([...teams, form.team]))
                  .filter(Boolean)
                  .sort()
                  .map((t) => (
                    <option key={t} value={t}>
                      {categoryLabel(t)}
                    </option>
                  ))}
                <option value="__new__">+ New team…</option>
              </select>
            )}
            <span className="mt-1 block text-[10px] text-slate-500">
              Top-level bucket (e.g. Kitchen Team, Tech). Pick <span className="font-medium">+ New team…</span> to create one.
            </span>
          </label>

          {/* Sub-category section appears only AFTER a team is
              picked — sequential flow per Himanshu's request:
              "when creating two category only then it will ask
              subcategory while choosing any one". For an existing
              template being edited, team is already set so this
              renders immediately. */}
          {form.team && form.team.trim() !== "" && (
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Sub-category in <span className="text-indigo-600 dark:text-indigo-400 normal-case font-semibold">{categoryLabel(form.team)}</span> *
              </span>
              {addingCategory ? (
                <div className="mt-1 flex items-center gap-1">
                  <input
                    autoFocus
                    type="text"
                    value={newCategoryDraft}
                    onChange={(e) => setNewCategoryDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitNewCategory();
                      } else if (e.key === "Escape") {
                        setAddingCategory(false);
                        setNewCategoryDraft("");
                      }
                    }}
                    placeholder="e.g. Announcement, Warning"
                    className={inputCls + " flex-1"}
                  />
                  <button
                    type="button"
                    onClick={commitNewCategory}
                    className="rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                    title="Save and select"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingCategory(false);
                      setNewCategoryDraft("");
                    }}
                    className="rounded-md border border-slate-300 dark:border-slate-700 px-2 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    title="Cancel"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                </div>
              ) : (
                <select
                  value={
                    // If the saved category isn't in the visible list
                    // (e.g. loading hasn't completed yet, or someone
                    // edited the DB directly), it still needs to
                    // render as selected so the form doesn't lose
                    // state. Add it transiently to the option list.
                    form.category
                  }
                  onChange={(e) => {
                    if (e.target.value === "__new__") {
                      setAddingCategory(true);
                      return;
                    }
                    setForm({ ...form, category: e.target.value });
                  }}
                  className={inputCls + " mt-1"}
                >
                  {Array.from(new Set([...categories, form.category]))
                    .filter(Boolean)
                    .sort()
                    .map((c) => (
                      <option key={c} value={c}>
                        {categoryLabel(c)}
                      </option>
                    ))}
                  <option value="__new__">+ New category…</option>
                </select>
              )}
              <span className="mt-1 block text-[10px] text-slate-500">
                Don&rsquo;t see the right fit? Pick <span className="font-medium">+ New category…</span> to create one.
              </span>
            </label>

            <label className="block">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Channel
              </span>
              <select
                value={form.channel}
                onChange={(e) =>
                  setForm({ ...form, channel: e.target.value })
                }
                className={inputCls + " mt-1"}
              >
                {CHANNELS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          )}

          {/* Hint when no team is picked yet — tells the admin what
              comes next instead of an empty space. Shown only on
              brand-new templates because edits always have a team. */}
          {(!form.team || form.team.trim() === "") && (
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
              <ArrowUp className="h-3.5 w-3.5" strokeWidth={2} /> Pick a team above to see its sub-category options.
            </div>
          )}

          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Body *
            </span>
            <textarea
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              rows={16}
              placeholder={`Hi {{employee.first_name}},\n\nWelcome aboard! Your joining date is {{employee.date_of_joining}} and your shift is {{employee.shift_name}}.\n\nThanks,\n{{hr.name}}`}
              className={inputCls + " mt-1 font-mono text-xs leading-5"}
              required
            />
            <span className="mt-1 block text-[10px] text-slate-500">
              Use placeholders like {`{{employee.name}}`},{" "}
              {`{{employee.date_of_joining}}`}, {`{{company.name}}`},{" "}
              {`{{hr.name}}`}, {`{{today}}`}. The live preview on the right
              flags any unknown placeholders before you save.
            </span>
          </label>

          <label className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm({ ...form, active: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="text-sm text-slate-700 dark:text-slate-300">
              Active — show this template in the picker
            </span>
          </label>

          {/* Attachment panel — single PDF (or image/doc) per template.
              Lives between the Active toggle and the Save row so it
              feels like part of the template body, not a separate
              feature. Uploads commit immediately — Save below is for
              the textual fields only. */}
          <AttachmentPanel
            isNew={isNew}
            attachment={attachment}
            busy={attachmentBusy}
            err={attachmentErr}
            msg={attachmentMsg}
            onPick={(f) => void uploadAttachment(f)}
            onRemove={() => void removeAttachment()}
            onView={() => setViewerOpen(true)}
            onDownloadPdf={(att) => void downloadAttachmentAsPdf(att)}
          />

          {attachment && viewerOpen && (
            <AttachmentViewerModal
              attachment={attachment}
              onClose={() => setViewerOpen(false)}
            />
          )}


          <div className="flex items-center justify-end gap-2 pt-2">
            <Link
              href="/admin/templates"
              className="text-xs text-slate-600 dark:text-slate-400 hover:underline"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving ? "Saving…" : isNew ? "Create template" : "Save changes"}
            </button>
          </div>
        </div>

        {/* Right column — live preview */}
        <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 p-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Live preview
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={copyToClipboard}
                disabled={!rendered.trim()}
                title="Copy preview text — paste into WhatsApp, email, etc."
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <Copy className="h-3.5 w-3.5" strokeWidth={2} /> Copy
              </button>
              <button
                type="button"
                onClick={downloadAsPdf}
                disabled={!rendered.trim()}
                title="Open a printable view — choose Save as PDF in the print dialog"
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                <FileDown className="h-3.5 w-3.5" strokeWidth={2} /> Download PDF
              </button>
            </div>
          </div>

          <ChannelPreview
            channel={form.channel}
            title={form.title}
            rendered={rendered}
          />

          {/* Show the attachment as an inline chip in the preview pane
              so the admin sees what the recipient will receive at a
              glance — text body + this PDF. The chip is also a real
              download link so HR can grab it directly from the
              preview without scrolling up. */}
          {attachment && (
            <a
              href={attachment.path}
              download={attachment.filename}
              className="inline-flex items-center gap-2 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/30 px-3 py-2 text-xs text-indigo-800 dark:text-indigo-200 hover:bg-indigo-100"
              title="Download attached file"
            >
              <FileIcon mime={attachment.mime} className="h-4 w-4 text-slate-400" />
              <span className="truncate max-w-[14rem] font-medium">{attachment.filename}</span>
              <span className="text-[10px] text-indigo-600 dark:text-indigo-400">
                {fmtFileSize(attachment.size_bytes)} · download
              </span>
            </a>
          )}

          {unresolvedPlaceholders.length > 0 && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <div className="flex items-center gap-1.5 font-semibold mb-1">
                <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} /> Unresolved placeholders ({unresolvedPlaceholders.length})
              </div>
              <div className="font-mono text-[11px] flex flex-wrap gap-x-3 gap-y-0.5">
                {[...new Set(unresolvedPlaceholders)].map((p) => (
                  <span key={p}>{p}</span>
                ))}
              </div>
              <div className="mt-1 text-[10px]">
                These won't get replaced when the message sends. Check
                spelling against the merge-fields list on the previous
                page.
              </div>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed";

// Render the template text with section-heading lines bolded. Matches
// the same rule used inside downloadAsPdf so the preview and the PDF
// stay visually identical.
function RenderedPreview({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-0.5">
      {lines.map((line, i) => {
        if (line.trim() === "") {
          return <div key={i} className="h-3" aria-hidden />;
        }
        if (isSectionHeading(line)) {
          return (
            <div
              key={i}
              className="font-bold text-[15px] text-slate-900 dark:text-slate-100 mt-2"
            >
              {line}
            </div>
          );
        }
        if (/^[-•]\s/.test(line.trim())) {
          return (
            <div key={i} className="pl-3">
              {line}
            </div>
          );
        }
        return <div key={i}>{line}</div>;
      })}
    </div>
  );
}

// Channel-aware live preview: wraps the rendered text in a UI that
// resembles where the recipient would actually see it — WhatsApp
// chat bubble, SMS thread, or email card. Helps admins eyeball the
// length + formatting BEFORE they send (a long onboarding doc
// belongs in email, a 2-line reminder in WhatsApp / SMS).
function ChannelPreview({
  channel,
  title,
  rendered,
}: {
  channel: string;
  title: string;
  rendered: string;
}) {
  const empty = !rendered.trim();
  const placeholder = (
    <span className="text-slate-400 italic">
      Type in the body — your preview will appear here.
    </span>
  );

  // Stable "now" approximation for the preview chrome. Fixed at noon
  // so the preview stays consistent across re-renders (the admin
  // editing for an hour shouldn't see "12:01 · 12:02 · 12:03 …").
  const sampleTime = "12:00 PM";

  if (channel === "whatsapp") {
    return (
      <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 min-h-[20rem]">
        {/* WhatsApp top bar */}
        <div className="flex items-center gap-3 bg-emerald-700 px-3 py-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/40 text-white text-sm font-semibold">
            HR
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-white truncate">
              {title || "HR Team"}
            </div>
            <div className="text-[10px] text-emerald-100">online</div>
          </div>
          <MoreVertical className="h-4 w-4 text-emerald-100" strokeWidth={2} />
        </div>
        {/* Chat backdrop */}
        <div
          className="px-4 py-5 min-h-[16rem]"
          style={{
            backgroundColor: "#efeae2",
            backgroundImage:
              "radial-gradient(circle at 20% 40%, rgba(0,0,0,0.025) 1px, transparent 1px), radial-gradient(circle at 80% 60%, rgba(0,0,0,0.025) 1px, transparent 1px)",
            backgroundSize: "16px 16px",
          }}
        >
          {empty ? (
            <div className="text-xs text-slate-500 italic">{placeholder}</div>
          ) : (
            <div className="relative max-w-[80%] rounded-lg bg-white px-3 py-2 shadow-sm">
              <div className="text-sm text-slate-800 leading-relaxed">
                <RenderedPreview text={rendered} />
              </div>
              <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-500">
                <span>{sampleTime}</span>
                <CheckCheck className="h-3 w-3 text-sky-500" strokeWidth={2} />
              </div>
              {/* Tiny bubble tail in the bottom-left */}
              <div
                className="absolute -left-1.5 bottom-0 h-2 w-2 bg-white"
                style={{ clipPath: "polygon(100% 0, 100% 100%, 0 100%)" }}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  if (channel === "sms") {
    return (
      <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 min-h-[20rem]">
        {/* SMS phone-style header */}
        <div className="flex items-center justify-between bg-slate-200 dark:bg-slate-800 px-4 py-2 border-b border-slate-300 dark:border-slate-700">
          <span className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
            <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} /> Messages
          </span>
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[60%]">
            {title || "HR"}
          </span>
          <Info className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" strokeWidth={2} />
        </div>
        <div className="px-4 py-5 min-h-[16rem]">
          {empty ? (
            <div className="text-xs text-slate-500 italic">{placeholder}</div>
          ) : (
            <>
              <div className="text-center text-[10px] uppercase tracking-wider text-slate-500 mb-2">
                Text Message · {sampleTime}
              </div>
              <div className="max-w-[85%] rounded-2xl bg-slate-200 dark:bg-slate-700 px-3 py-2 text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                <RenderedPreview text={rendered} />
              </div>
              <div className="mt-2 text-[10px] text-slate-500">
                {/* Render approximate segments — SMS caps each segment at
                    160 chars (single-encoded) or 70 (Unicode); we show
                    the simpler 160 estimate so admins know when their
                    long text will split into multiple billable messages. */}
                ~{Math.max(1, Math.ceil(rendered.length / 160))} SMS segment
                {Math.max(1, Math.ceil(rendered.length / 160)) === 1 ? "" : "s"}
                {" · "}
                {rendered.length} char{rendered.length === 1 ? "" : "s"}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  if (channel === "email") {
    // Split body at the first blank line into a 1-line subject candidate
    // + the rest of the body. If there's no blank line we use the title
    // for the subject (typical Joining / Trial templates start with
    // "Hi {{first_name}}," so the title makes a cleaner subject).
    const firstLine = rendered.split("\n").find((l) => l.trim() !== "") || "";
    const subject = title || firstLine.slice(0, 80);
    const todayHuman = new Date().toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

    return (
      <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 min-h-[20rem] shadow-sm">
        {/* Gmail-style top app bar */}
        <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-900/60 px-4 py-2 border-b border-slate-200 dark:border-slate-700">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <Mail className="h-4 w-4 text-slate-400" strokeWidth={2} />
            <span className="font-semibold">Inbox</span>
            <span className="text-slate-400">·</span>
            <span>1 of 1,247</span>
          </div>
          <div className="flex items-center gap-2 text-slate-400">
            <span title="Archive"><Archive className="h-3.5 w-3.5" strokeWidth={2} /></span>
            <span title="Delete"><Trash2 className="h-3.5 w-3.5" strokeWidth={2} /></span>
            <span title="Mark unread"><MailOpen className="h-3.5 w-3.5" strokeWidth={2} /></span>
          </div>
        </div>

        {/* Subject line — biggest text in the email, like Gmail */}
        <div className="px-5 pt-4 pb-2 flex items-start justify-between gap-3">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-snug">
            {subject || "(no subject)"}
          </h3>
          <button
            type="button"
            className="text-slate-400 hover:text-amber-500 shrink-0"
            title="Star (mock)"
            aria-label="Star"
          >
            <Star className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        {/* Sender row — avatar + name + email + timestamp */}
        <div className="flex items-start gap-3 px-5 py-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-500 text-white font-semibold">
            HR
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                HR Team{" "}
                <span className="text-xs font-normal text-slate-500">
                  &lt;hr@thesaladhouse.co&gt;
                </span>
              </div>
              <div className="text-xs text-slate-500 whitespace-nowrap">
                {todayHuman} · {sampleTime}
              </div>
            </div>
            {/* Recipients changed 2026-06-03: show the actual HR /
                ownership distribution list so the preview accurately
                reflects what the email going out will look like.
                Divya = owner addressee; HR + Shashank = CC. */}
            <div className="text-xs text-slate-500 mt-0.5">
              To{" "}
              <span className="text-slate-700 dark:text-slate-300">
                divya@amigo.gg
              </span>
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Cc{" "}
              <span className="text-slate-700 dark:text-slate-300">
                hr@amigo.gg
              </span>{" "}
              and{" "}
              <span className="text-slate-700 dark:text-slate-300">
                shashank@amigo.gg
              </span>
            </div>
          </div>
        </div>

        {/* Email body — roomy left padding so it lines up with the avatar's column */}
        <div className="px-5 py-5 text-sm text-slate-800 dark:text-slate-100 leading-relaxed min-h-[12rem]">
          {empty ? placeholder : <RenderedPreview text={rendered} />}
        </div>

        {/* Reply / Forward action bar (mock — visual only) */}
        {!empty && (
          <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 flex flex-wrap gap-2">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <Reply className="h-3.5 w-3.5" strokeWidth={2} /> Reply
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <Forward className="h-3.5 w-3.5" strokeWidth={2} /> Forward
            </button>
          </div>
        )}
      </div>
    );
  }

  // "any" or unknown channel — generic plain card. Same as the
  // previous default behaviour.
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 text-sm text-slate-800 dark:text-slate-100 min-h-[20rem] font-sans leading-relaxed">
      {empty ? placeholder : <RenderedPreview text={rendered} />}
    </div>
  );
}

// ---- Attachment upload panel ----------------------------------------
// Renders below the template body in the edit form. Two modes:
//   (a) No file yet — drag-drop zone + Upload button + accepted types
//   (b) File present — chip with icon + filename + size + Download +
//       Replace (picks a new file, same endpoint) + Remove
// Uploads are immediate (no "Save" needed); the backend takes a
// multipart POST and writes to /uploads/template-attachments/<id>/.
function AttachmentPanel({
  isNew,
  attachment,
  busy,
  err,
  msg,
  onPick,
  onRemove,
  onView,
  onDownloadPdf,
}: {
  isNew: boolean;
  attachment: AttachmentMeta | null;
  busy: "idle" | "uploading" | "removing";
  err: string | null;
  msg: string | null;
  onPick: (file: File) => void;
  onRemove: () => void;
  onView: () => void;
  onDownloadPdf: (att: AttachmentMeta) => void;
}) {
  const [dragOver, setDragOver] = useState(false);

  function handleFile(f: File | undefined | null) {
    if (!f) return;
    onPick(f);
  }

  // For brand-new templates we can't upload yet — the backend needs
  // the template id to attach to. Show a gentle hint instead.
  if (isNew) {
    return (
      <div className="flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-3 text-xs text-slate-500 dark:text-slate-400">
        <Paperclip className="h-5 w-5 shrink-0 text-slate-400" strokeWidth={2} /> Save this template first — then you can attach a PDF (or
        image / DOC) up to 10 MB.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
          Attachment
        </span>
        <span className="text-[10px] text-slate-400">
          PDF · JPG · PNG · WEBP · max 10 MB · downloads always as PDF
        </span>
      </div>

      {attachment ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <FileIcon mime={attachment.mime} className="h-6 w-6 shrink-0 text-slate-400" />
          <div className="flex-1 min-w-0">
            <div className="truncate text-sm font-medium text-slate-800 dark:text-slate-100">
              {attachment.filename}
            </div>
            <div className="text-[11px] text-slate-500">
              {fmtFileSize(attachment.size_bytes)} · {attachment.mime}
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {canPreviewInline(attachment.mime) && (
              <button
                type="button"
                onClick={onView}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60"
                title="Preview the file in a modal — no download needed"
              >
                <Eye className="h-3.5 w-3.5" strokeWidth={2} /> View
              </button>
            )}
            <button
              type="button"
              onClick={() => onDownloadPdf(attachment)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              title="Download as PDF — images wrap inside a PDF page, PDFs stream as-is"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={2} /> Download as PDF
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50 dark:bg-indigo-950/40 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/60">
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} /> Replace
              <input
                type="file"
                className="hidden"
                accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => handleFile(e.target.files?.[0])}
                disabled={busy !== "idle"}
              />
            </label>
            <button
              type="button"
              onClick={onRemove}
              disabled={busy !== "idle"}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2} /> {busy === "removing" ? "Removing…" : "Remove"}
            </button>
          </div>
        </div>
      ) : (
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            handleFile(e.dataTransfer.files?.[0]);
          }}
          className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-5 text-center transition ${
            dragOver
              ? "border-indigo-400 bg-indigo-50/50 dark:bg-indigo-950/40"
              : "border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 hover:border-indigo-300"
          } ${busy === "uploading" ? "opacity-60 pointer-events-none" : ""}`}
        >
          <Paperclip className="h-5 w-5 text-slate-400" strokeWidth={2} />
          <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
            {busy === "uploading" ? "Uploading…" : "Click to upload or drag a file here"}
          </span>
          <span className="text-[11px] text-slate-500">
            One file per template. Replaces silently if you upload again later.
          </span>
          <input
            type="file"
            className="hidden"
            accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
            onChange={(e) => handleFile(e.target.files?.[0])}
            disabled={busy !== "idle"}
          />
        </label>
      )}

      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      {msg && !err && (
        <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          <Check className="h-3.5 w-3.5" strokeWidth={2} /> {msg}
        </div>
      )}
    </div>
  );
}

// ---- AttachmentViewerModal -----------------------------------------
// Full-screen modal preview of the template's attached file. PDFs go
// in an <iframe>, images in <img>. Other MIMEs (DOC/DOCX) hide the
// View button entirely, so this component only ever renders for
// previewable types. ESC closes; click on the backdrop closes too.
function AttachmentViewerModal({
  attachment,
  onClose,
}: {
  attachment: AttachmentMeta;
  onClose: () => void;
}) {
  // Esc-to-close, focus trap, and body-scroll lock via the shared
  // a11y hook (replaces the hand-rolled keydown + overflow effect).
  const ref = useRef<HTMLDivElement>(null);
  useModalA11y(ref, { open: true, onClose });

  const isPdf = attachment.mime === "application/pdf";
  const isImage = attachment.mime.startsWith("image/");

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex flex-col bg-black/80 backdrop-blur-sm"
      onClick={(e) => {
        // Backdrop click closes; clicks INSIDE the inner box won't
        // reach here because of stopPropagation below.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Top bar — filename + Open in new tab + Close */}
      <div
        className="flex items-center justify-between gap-3 bg-slate-900 px-4 py-2.5 text-white shadow"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex items-center gap-2">
          <FileIcon mime={attachment.mime} className="h-4 w-4 shrink-0 text-slate-400" />
          <span className="truncate text-sm font-medium" title={attachment.filename}>
            {attachment.filename}
          </span>
          <span className="text-[11px] text-slate-400 shrink-0">
            · {fmtFileSize(attachment.size_bytes)}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <a
            href={attachment.path}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-600 bg-slate-800 px-3 py-1 text-[11px] hover:bg-slate-700"
          >
            <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} /> Open in new tab
          </a>
          <a
            href={attachment.path}
            download={attachment.filename}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-600 bg-slate-800 px-3 py-1 text-[11px] hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={2} /> Download
          </a>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-md bg-rose-500 px-3 py-1 text-[11px] font-medium hover:bg-rose-400"
            aria-label="Close preview"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2} /> Close (ESC)
          </button>
        </div>
      </div>

      {/* Viewer body — fills the rest of the screen */}
      <div className="flex-1 overflow-auto p-2 sm:p-4" onClick={(e) => e.stopPropagation()}>
        {isPdf ? (
          <iframe
            src={attachment.path}
            className="h-full w-full rounded-lg bg-white"
            title={attachment.filename}
          />
        ) : isImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={attachment.path}
            alt={attachment.filename}
            className="mx-auto max-h-full max-w-full rounded-lg bg-white object-contain"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-white">
            <div className="rounded-xl border border-slate-700 bg-slate-800 p-6 text-center text-sm">
              <div className="mb-2 flex justify-center"><Paperclip className="h-6 w-6 text-slate-400" strokeWidth={2} /></div>
              <div className="font-medium">Inline preview not supported for this file type.</div>
              <div className="text-[11px] text-slate-400 mt-1">
                Use the Download button above to open it locally.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
