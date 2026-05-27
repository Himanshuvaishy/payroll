import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy — Amigo Payroll",
  description:
    "How Amigo Payroll collects, uses, shares, and protects your personal data.",
};

const LAST_UPDATED = "27 May 2026";

type Section = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  link?: { href: string; label: string };
};

const INTRO =
  "Amigo Payroll (the App) is provided by Amigo Softcom (we, us). The App is an attendance and payroll tool used by organizations (your employer) to manage their staff. For most users, your employer decides how your data is used and is its controller; we process it on their behalf to provide the service. This policy explains what we collect, why, and your choices.";

const SECTIONS: Section[] = [
  {
    heading: "1. Information we collect",
    bullets: [
      "Account & contact details: your name, phone number, and (optionally) email address, to create and secure your account.",
      "Profile photo: an optional avatar you choose from your gallery.",
      "Attendance check-in data: at check-in and check-out we record the time, your precise device location, and a camera selfie, to verify attendance. Location is collected only at the moment of check-in/out — never in the background.",
      "Documents you upload: files you choose to submit, such as identity documents (e.g. PAN, Aadhaar), bank documents, offer letters, salary slips, and reimbursement receipts. Some contain sensitive or government-issued identifiers; we collect them only because your employer requires them for HR and payroll, and only when you upload them.",
      "Reimbursement details: expense amounts, dates, and descriptions you enter when submitting a claim.",
      "Device info for notifications: a Firebase Cloud Messaging token, your platform, and app version, to deliver shift reminders and updates.",
      "Activity in the App: attendance, leave requests, and reimbursement claims you create.",
    ],
    paragraphs: [
      "We do not collect your date of birth, home address, or bank/UPI numbers in the App, and we use no advertising or analytics SDKs.",
    ],
  },
  {
    heading: "2. How we use your information",
    paragraphs: [
      "To authenticate you; record and verify attendance; process leave and reimbursement requests; display your payslips and tax details; send you notifications; and provide attendance and payroll services to your employer. We do not sell your data or use it for advertising.",
    ],
  },
  {
    heading: "3. How information is shared",
    paragraphs: [
      "We share data only with service providers who help us run the App, under contract and only as needed:",
    ],
    bullets: [
      "Hosting: DigitalOcean, where your organization's data is stored.",
      "SMS one-time passwords: Twilio, to send login OTPs to your phone.",
      "Push notifications: Google Firebase Cloud Messaging.",
      "Your employer: the organization you belong to can access the data you submit (attendance, documents, claims, etc.).",
    ],
  },
  {
    heading: "4. Data security",
    paragraphs: [
      "All data is transmitted over encrypted HTTPS connections. We apply access controls so that only your employer's authorized administrators can view your records.",
    ],
  },
  {
    heading: "5. Data retention & deletion",
    paragraphs: [
      "We retain your data for as long as your account is active or as your employer requires for payroll and HR records and to meet legal obligations. You can request deletion of your account and associated personal data at any time — we action requests within 30 days. Some records may be retained where required by law even after a deletion request.",
    ],
    link: { href: "/account-deletion", label: "Request account & data deletion →" },
  },
  {
    heading: "6. Children",
    paragraphs: [
      "The App is intended for working adults and is not directed at children under 18.",
    ],
  },
  {
    heading: "7. Your rights",
    paragraphs: [
      "Subject to applicable law (including India's Digital Personal Data Protection Act, 2023), you may request access to, correction of, or deletion of your personal data. Contact us using the details below; for records held by your employer we will direct your request to them where appropriate.",
    ],
  },
  {
    heading: "8. Changes to this policy",
    paragraphs: [
      "We may update this policy from time to time. We will post the revised version on this page with an updated date above.",
    ],
  },
  {
    heading: "9. Contact",
    paragraphs: [
      "Amigo Softcom — privacy@amigo.gg",
      "Gurugram, Haryana, India",
    ],
  },
];

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 px-4 py-12">
      <main className="mx-auto w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-6 sm:p-10 shadow-xl">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-100 dark:bg-indigo-500/15 text-lg font-bold text-indigo-600 dark:text-indigo-300">
              ₹
            </span>
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Amigo Payroll
            </span>
          </div>
          <Link
            href="/login"
            className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          >
            ← Back to sign in
          </Link>
        </div>

        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Privacy Policy
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Last updated: {LAST_UPDATED}
        </p>

        <p className="mt-6 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
          {INTRO}
        </p>

        {SECTIONS.map((section) => (
          <section key={section.heading} className="mt-7">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {section.heading}
            </h2>
            {section.paragraphs?.map((p, i) => (
              <p
                key={i}
                className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300"
              >
                {p}
              </p>
            ))}
            {section.bullets && (
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                {section.bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            )}
            {section.link && (
              <Link
                href={section.link.href}
                className="mt-3 inline-block text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                {section.link.label}
              </Link>
            )}
          </section>
        ))}
      </main>
    </div>
  );
}
