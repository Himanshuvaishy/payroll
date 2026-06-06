import { redirect } from "next/navigation";

/**
 * /ats — sends visitors straight to the public job listings. The actual
 * "landing" is /ats/jobs (header CTA also points there). Anyone with an
 * existing candidate session can click "My applications" in the header
 * to jump into their dashboard.
 */
export default function AtsRootRedirect() {
  redirect("/ats/jobs");
}
