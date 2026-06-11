import { redirect } from "next/navigation";

// /ats/employer index — Pipeline is the ATS landing page (Himanshu
// 2026-06-10, after the Dashboard was removed). Server-side redirect
// so typing the bare URL never 404s.
export default function AtsEmployerIndex() {
  redirect("/ats/employer/pipeline");
}
