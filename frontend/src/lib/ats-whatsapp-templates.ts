// Stage-aware WhatsApp message templates for the ATS Pipeline.
//
// Manager (Divya / Himanshu) 2026-06-09: clicking the WhatsApp icon
// on a candidate should pre-fill a stage-appropriate message into
// wa.me's ?text= param instead of opening a blank chat. Saves HR
// from re-typing the same "Hi {name}, you're shortlisted" lines
// twenty times a day during a hiring sprint.
//
// Templates are kitchen-context, India-tone, English (Hinglish-
// friendly). Placeholders in {curly} get substituted with candidate
// data; placeholders in [SQUARE] are intentional gaps HR should
// fill before sending (time, location, salary) — they signal
// "edit this" without the message looking complete.
//
// Stages match Thn.Applications.Application @statuses. Unknown
// stages fall through to a generic greeting.

export type ApplicantForTemplate = {
  candidate?: { name?: string | null; phone?: string | null } | null;
  job?: { title?: string | null } | null;
};

// One canonical template per stage. Edit these in place when the
// hiring team wants different wording — no UI surface to manage
// them per-company yet (kitchen SMB volume doesn't justify it).
//
// Tone: warm but professional, India-English (no Hinglish), "Hello"
// greeting across the board so the messages read consistently to a
// candidate moving through stages. Square-bracket placeholders are
// intentional gaps HR fills in before sending.
const TEMPLATES: Record<string, string> = {
  applied:
    "Hello {name}, thank you for applying for the {job} role at The Salad House. We have received your application and will review your profile carefully. We'll be in touch with the next steps shortly.",

  contacted:
    "Hello {name}, this is regarding your application for the {job} role at The Salad House. We'd like to connect for a quick chat — could you share a convenient time to talk?",

  shortlisted:
    "Hello {name}, great news — you have been shortlisted for the {job} role at The Salad House. We'd like to invite you for a trial day at our kitchen. Could you share your availability this week?",

  trial_scheduled:
    "Hello {name}, your trial for the {job} role at The Salad House is scheduled. Please arrive by [TIME] at [LOCATION]. Wear comfortable kitchen-appropriate clothes and closed shoes — you'll be on the kitchen floor with the team. Please reply to confirm.",

  // Legacy alias — old rows that still have status="interview" get
  // the same trial-scheduled message.
  interview:
    "Hello {name}, your trial for the {job} role at The Salad House is scheduled. Please arrive by [TIME] at [LOCATION]. Wear comfortable kitchen-appropriate clothes and closed shoes — you'll be on the kitchen floor with the team. Please reply to confirm.",

  no_show_for_trial:
    "Hello {name}, we noticed you couldn't make it to your trial today. We hope everything is okay. Please let us know if you would like to reschedule for another day this week.",

  rejected_post_trial:
    "Hello {name}, thank you for taking the time to attend the trial at The Salad House. After careful consideration, we have decided to move forward with other candidates for this role. We genuinely appreciate your effort and wish you the very best for your career ahead.",

  offered:
    "Hello {name}, we are pleased to offer you the {job} role at The Salad House. The compensation is ₹[AMOUNT] per month and we would like you to start on [DATE]. Please confirm whether you would like to accept the offer.",

  accepted:
    "Hello {name}, wonderful — we are excited to have you joining The Salad House team. We will share the final joining details and documents required shortly. Welcome aboard!",

  hired:
    "Hello {name}, welcome to The Salad House. Your first day will be [DATE]. Please reach the kitchen by [TIME]. Kindly bring [DOCUMENTS] for onboarding. Looking forward to having you on the team.",

  joined:
    "Hello {name}, hope your first few days at The Salad House are going well. Please reach out if you need anything or have any questions — we're here to help.",

  on_hold:
    "Hello {name}, your application for the {job} role at The Salad House is currently on hold while we evaluate other candidates. We will get back to you with an update in the next few days. Thank you for your patience.",

  rejected:
    "Hello {name}, thank you for your interest in the {job} role at The Salad House. After review, we have decided not to move forward with your application at this time. We appreciate the effort you put in and wish you the best in your job search.",

  no_show:
    "Hello {name}, we noticed you did not check in today. We hope everything is okay — please let us know the reason and whether we should expect you tomorrow.",

  withdrawn:
    "Hello {name}, thank you for your time and interest in The Salad House. The application has been closed for now. Please feel free to reach out if you ever want to revisit the {job} role with us.",
};

/**
 * Render a stage-appropriate WhatsApp message for a candidate.
 *
 * Resolution order (Divya 2026-06-09 — "use HR template if present,
 * otherwise what you choose keep it"):
 *   1. HR-customized template body for this stage (passed in via
 *      `hrOverrides`, fetched from /api/ats/employer/whatsapp-templates).
 *      Supports {{path.to.field}} placeholders matching the payroll
 *      Templates.render/2 convention.
 *   2. Hardcoded English default for this stage from TEMPLATES below.
 *   3. Generic "Hello {name}, this is regarding..." fallback.
 *
 * Both forms support a small set of merge placeholders:
 *   {name} or {{candidate.name}}        → candidate full name
 *   {job}  or {{job.title}}             → job title
 *   {{candidate.phone}}                 → candidate phone (if HR uses it)
 *   {{company.name}}                    → "The Salad House" (or scope co.)
 */
export function whatsAppMessageForStage(
  status: string | null | undefined,
  applicant: ApplicantForTemplate,
  hrOverrides?: Record<string, string> | null,
  companyName?: string
): string {
  const hr = status && hrOverrides ? hrOverrides[status] : null;
  const template = hr || (status && TEMPLATES[status]) || GENERIC_TEMPLATE;

  // Friendly fallbacks so a missing field reads naturally — "Hello
  // there" instead of "Hello {name}", "the role" instead of
  // "the {job}".
  const name = applicant.candidate?.name?.trim() || "there";
  const job = applicant.job?.title?.trim() || "role";
  const phone = applicant.candidate?.phone?.trim() || "";
  const company = companyName?.trim() || "The Salad House";

  return (
    template
      // Simple {curly} form used by our defaults.
      .replace(/\{name\}/g, name)
      .replace(/\{job\}/g, job)
      // {{path.to.field}} form matching payroll Templates.render/2.
      // HR creating a template via /admin/templates uses this form
      // (their muscle memory from the joining / trial / exit
      // templates they already maintain).
      .replace(/\{\{\s*candidate\.name\s*\}\}/g, name)
      .replace(/\{\{\s*candidate\.phone\s*\}\}/g, phone)
      .replace(/\{\{\s*job\.title\s*\}\}/g, job)
      .replace(/\{\{\s*company\.name\s*\}\}/g, company)
  );
}

const GENERIC_TEMPLATE =
  "Hello {name}, this message is regarding your application for the {job} role at The Salad House. We'll be in touch soon.";
