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
  candidate?: { name?: string | null } | null;
  job?: { title?: string | null } | null;
};

// One canonical template per stage. Edit these in place when the
// hiring team wants different wording — no UI surface to manage
// them per-company yet (kitchen SMB volume doesn't justify it).
const TEMPLATES: Record<string, string> = {
  applied:
    "Namaste {name}, thanks for applying for the {job} role at The Salad House. We'll review your profile and get back to you soon.",

  shortlisted:
    "Hi {name}, good news — you've been shortlisted for the {job} role at The Salad House. Can we schedule a trial day at our kitchen this week?",

  trial_scheduled:
    "Hi {name}, your trial for the {job} role at The Salad House is confirmed. Please reach by [TIME] at [LOCATION]. Wear comfortable clothes — you'll be on the kitchen floor. Reply to confirm.",

  // Legacy alias — old rows that still have status="interview" get
  // the same trial-scheduled message.
  interview:
    "Hi {name}, your trial for the {job} role at The Salad House is confirmed. Please reach by [TIME] at [LOCATION]. Wear comfortable clothes — you'll be on the kitchen floor. Reply to confirm.",

  no_show_for_trial:
    "Hi {name}, we missed you at the trial today. Hope everything is okay. Would you like to reschedule? Let us know.",

  rejected_post_trial:
    "Hi {name}, thank you for taking the time to attend the trial. After review, we've decided to move forward with other candidates. We wish you all the best.",

  offered:
    "Hi {name}, congratulations! We'd like to offer you the {job} role at The Salad House. Salary will be ₹[AMOUNT]/month and your start date would be [DATE]. Please confirm if you accept.",

  accepted:
    "Hi {name}, great to have you joining us! We'll share the final joining details shortly. Welcome to The Salad House family.",

  hired:
    "Hi {name}, welcome aboard! Your first day at The Salad House is [DATE]. Please reach the kitchen by [TIME]. Bring [DOCUMENTS]. Excited to have you.",

  joined:
    "Hi {name}, hope you're settling in well at The Salad House. Let us know if you need anything during your first week.",

  on_hold:
    "Hi {name}, we're currently reviewing other candidates for the {job} role. We'll get back to you in a few days. Thanks for your patience.",

  rejected:
    "Hi {name}, thanks for your interest in the {job} role at The Salad House. Unfortunately we're not moving forward this time. We wish you the best.",

  no_show:
    "Hi {name}, we noticed you didn't make it in. Hope everything is okay — let us know if you'd like to reschedule.",

  withdrawn:
    "Hi {name}, thanks for your time. Reach out if you ever change your mind about the {job} role at The Salad House.",
};

// Render a stage-appropriate message for a candidate. Substitutes
// {name} and {job} from the applicant payload. Falls back to a
// generic greeting when the stage is unknown or the candidate has
// no name (sourced-but-unnamed imports).
export function whatsAppMessageForStage(
  status: string | null | undefined,
  applicant: ApplicantForTemplate
): string {
  const template = (status && TEMPLATES[status]) || GENERIC_TEMPLATE;

  // Friendly fallbacks so a missing field reads naturally — "Hi there"
  // instead of "Hi {name}", "the role" instead of "the {job}".
  const name = applicant.candidate?.name?.trim() || "there";
  const job = applicant.job?.title?.trim() || "role";

  return template.replace(/\{name\}/g, name).replace(/\{job\}/g, job);
}

const GENERIC_TEMPLATE =
  "Hi {name}, this is regarding your application for the {job} role at The Salad House.";
