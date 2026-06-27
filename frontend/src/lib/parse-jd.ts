import { getAtsToken } from "@/lib/api";

/**
 * Fields returned by POST /api/ats/employer/jobs/parse-jd (Thn.Jds.parse).
 * AI-extracted from an uploaded JD (PDF / DOCX / TXT). All optional —
 * the parser returns null for anything it can't find.
 */
export type JdFields = {
  title?: string | null;
  hiring_type?: string | null; // internship | full_time | part_time | freelance
  department_name?: string | null;
  city_name?: string | null;
  location_text?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  openings?: number | null;
  experience_text?: string | null;
  description?: string | null; // safe HTML
  requirements?: string | null; // safe HTML
};

function atsBase() {
  return (
    process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
    "/api/ats"
  );
}

/**
 * Upload a JD file and get back the AI-extracted job fields. Multipart —
 * the browser sets the boundary, so we must NOT set content-type here.
 */
export async function parseJdFile(file: File): Promise<JdFields> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch(`${atsBase()}/employer/jobs/parse-jd`, {
    method: "POST",
    headers: { authorization: `Bearer ${getAtsToken() || ""}` },
    body: fd,
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) {
    const b = body as { message?: string; error?: string } | null;
    throw new Error(b?.message || b?.error || `Couldn't read the JD (${res.status})`);
  }
  return ((body as { data?: JdFields })?.data || {}) as JdFields;
}
