"use client";

import { createContext, ReactNode, useContext, useEffect, useState } from "react";
import { useAutoTranslate } from "./auto-translate";

export type Lang = "en" | "hi" | "bn";

const STORAGE_KEY = "amigo_pay_lang";

export const LANGS: { code: Lang; label: string; native: string }[] = [
  { code: "en", label: "English", native: "English" },
  { code: "hi", label: "Hindi", native: "हिन्दी" },
  { code: "bn", label: "Bengali", native: "বাংলা" },
];

type Dict = Record<string, string>;

const translations: Record<Lang, Dict> = {
  en: {
    appName: "Amigo's PayRoll",
    builtFor: "Built for Indian payroll",
    taglineShort: "Payroll, attendance & leave — made simple.",
    taglineLong:
      "Sign in to mark your attendance, apply for leave, and check your salary — all in one place.",
    ctaSignIn: "Sign in",
    ctaGetStarted: "Get started",
    ctaCreateAccount: "Create your account",
    alreadyHaveAccount: "Already have an account?",
    newCompany: "New company?",
    forgotPassword: "Forgot password?",
    feature1Title: "Mark attendance",
    feature1Body: "Selfie check-in, no buttons or paperwork.",
    feature2Title: "Apply for leave",
    feature2Body: "Tap to ask, manager approves on phone.",
    feature3Title: "See your salary",
    feature3Body: "Net pay, deductions, tax — clear breakdown.",
    noCardRequired: "Free to start. No card required.",
    employeeNote: "Employees: ask your admin for an invite link.",
    languageLabel: "Language",
    welcomeBack: "Welcome back",
    welcome: "Welcome",
    emailOrPhone: "Email or phone",
    password: "Password",
    code6digit: "6-digit code",
    continueBtn: "Continue",
    signingIn: "Signing in…",
    sendCode: "Send code",
    sending: "Sending…",
    verifyAndSignIn: "Verify & sign in",
    verifying: "Verifying…",
    emailAndPassword: "Email & password",
    phoneOtp: "Phone OTP",
    nav_dashboard: "Dashboard",
    nav_my_pay: "My Pay",
    nav_attendance: "Attendance",
    nav_reimbursements: "Reimbursements",
    nav_tax: "Tax Deductions",
    nav_compliance: "Compliance",
    nav_documents: "Documents",
    nav_employees: "Employees",
    nav_daily_attendance: "Daily Attendance",
    nav_late_report: "Late Report",
    nav_admin_leave_policy: "Leave Policy",
    nav_leave_policy: "Leave Policy",
    nav_pay_runs: "Pay Runs",
    nav_devices: "Kiosk Devices",
    nav_templates: "HR Templates",
    nav_admin_section: "Admin",
    nav_hr_section: "HR (read-only)",
    nav_self_service: "Self-service",
    sign_out: "Sign out",
  },
  hi: {
    appName: "अमीगो पेरोल",
    builtFor: "भारतीय पेरोल के लिए बनाया गया",
    taglineShort: "पेरोल, हाज़िरी और छुट्टी — आसान बनाया।",
    taglineLong:
      "हाज़िरी लगाने, छुट्टी माँगने और अपना वेतन देखने के लिए साइन इन करें — सब एक जगह।",
    ctaSignIn: "साइन इन",
    ctaGetStarted: "शुरू करें",
    ctaCreateAccount: "अपना खाता बनाएँ",
    alreadyHaveAccount: "पहले से खाता है?",
    newCompany: "नई कंपनी?",
    forgotPassword: "पासवर्ड भूल गए?",
    feature1Title: "हाज़िरी लगाएँ",
    feature1Body: "सेल्फी चेक-इन, कोई कागज़ नहीं।",
    feature2Title: "छुट्टी माँगें",
    feature2Body: "एक टैप में माँगें, मैनेजर मोबाइल पर मंज़ूर करते हैं।",
    feature3Title: "अपना वेतन देखें",
    feature3Body: "नेट पे, कटौती, टैक्स — साफ़ हिसाब।",
    noCardRequired: "शुरू करना मुफ़्त। कार्ड ज़रूरी नहीं।",
    employeeNote: "कर्मचारी: अपने एडमिन से इन्वाइट लिंक माँगें।",
    languageLabel: "भाषा",
    welcomeBack: "वापस स्वागत है",
    welcome: "स्वागत है",
    emailOrPhone: "ईमेल या फ़ोन",
    password: "पासवर्ड",
    code6digit: "6-अंकों का कोड",
    continueBtn: "आगे बढ़ें",
    signingIn: "साइन इन हो रहा है…",
    sendCode: "कोड भेजें",
    sending: "भेज रहा है…",
    verifyAndSignIn: "जाँचें और साइन इन करें",
    verifying: "जाँच रहा है…",
    emailAndPassword: "ईमेल और पासवर्ड",
    phoneOtp: "फ़ोन OTP",
    nav_dashboard: "डैशबोर्ड",
    nav_my_pay: "मेरा वेतन",
    nav_attendance: "हाज़िरी",
    nav_reimbursements: "रीइम्बर्समेंट",
    nav_tax: "टैक्स कटौती",
    nav_compliance: "अनुपालन",
    nav_documents: "दस्तावेज़",
    nav_employees: "कर्मचारी",
    nav_daily_attendance: "दैनिक हाज़िरी",
    nav_late_report: "देर रिपोर्ट",
    nav_admin_leave_policy: "अवकाश नीति",
    nav_leave_policy: "अवकाश नीति",
    nav_pay_runs: "पे रन",
    nav_devices: "किओस्क डिवाइस",
    nav_templates: "एचआर टेम्पलेट",
    nav_admin_section: "एडमिन",
    nav_hr_section: "HR (केवल देखें)",
    nav_self_service: "सेल्फ़-सर्विस",
    sign_out: "साइन आउट",
  },
  bn: {
    appName: "Amigo's PayRoll",
    builtFor: "ভারতীয় পেরোলের জন্য তৈরি",
    taglineShort: "পেরোল, উপস্থিতি ও ছুটি — সহজ করে।",
    taglineLong:
      "উপস্থিতি দিতে, ছুটির আবেদন করতে এবং বেতন দেখতে সাইন ইন করুন — সব এক জায়গায়।",
    ctaSignIn: "সাইন ইন",
    ctaGetStarted: "শুরু করুন",
    ctaCreateAccount: "অ্যাকাউন্ট তৈরি করুন",
    alreadyHaveAccount: "ইতিমধ্যে অ্যাকাউন্ট আছে?",
    newCompany: "নতুন কোম্পানি?",
    forgotPassword: "পাসওয়ার্ড ভুলে গেছেন?",
    feature1Title: "উপস্থিতি দিন",
    feature1Body: "সেলফি চেক-ইন, কোনো কাগজপত্র নেই।",
    feature2Title: "ছুটির আবেদন",
    feature2Body: "একটি ট্যাপে আবেদন, ম্যানেজার মোবাইলে অনুমোদন।",
    feature3Title: "বেতন দেখুন",
    feature3Body: "নেট পে, কর্তন, কর — পরিষ্কার হিসাব।",
    noCardRequired: "শুরু করা ফ্রি। কার্ড লাগবে না।",
    employeeNote: "কর্মীরা: আপনার অ্যাডমিনের কাছ থেকে ইনভাইট লিঙ্ক নিন।",
    languageLabel: "ভাষা",
    welcomeBack: "ফিরে আসার জন্য স্বাগতম",
    welcome: "স্বাগতম",
    emailOrPhone: "ইমেল বা ফোন",
    password: "পাসওয়ার্ড",
    code6digit: "৬-সংখ্যার কোড",
    continueBtn: "এগিয়ে যান",
    signingIn: "সাইন ইন হচ্ছে…",
    sendCode: "কোড পাঠান",
    sending: "পাঠাচ্ছে…",
    verifyAndSignIn: "যাচাই করে সাইন ইন",
    verifying: "যাচাই হচ্ছে…",
    emailAndPassword: "ইমেল ও পাসওয়ার্ড",
    phoneOtp: "ফোন OTP",
    nav_dashboard: "ড্যাশবোর্ড",
    nav_my_pay: "আমার বেতন",
    nav_attendance: "উপস্থিতি",
    nav_reimbursements: "রিইম্বার্সমেন্ট",
    nav_tax: "কর কর্তন",
    nav_compliance: "কমপ্লায়েন্স",
    nav_documents: "ডকুমেন্টস",
    nav_employees: "কর্মী",
    nav_daily_attendance: "দৈনিক উপস্থিতি",
    nav_late_report: "বিলম্ব রিপোর্ট",
    nav_admin_leave_policy: "ছুটি নীতি",
    nav_leave_policy: "ছুটি নীতি",
    nav_pay_runs: "পে রান",
    nav_devices: "কিওস্ক ডিভাইস",
    nav_templates: "এইচআর টেমপ্লেট",
    nav_admin_section: "অ্যাডমিন",
    nav_hr_section: "HR (শুধু দেখুন)",
    nav_self_service: "সেলফ-সার্ভিস",
    sign_out: "সাইন আউট",
  },
};

type Ctx = {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: string) => string;
};

const I18nCtx = createContext<Ctx | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) as Lang | null;
      if (saved && ["en", "hi", "bn"].includes(saved)) {
        setLangState(saved);
        document.documentElement.lang = saved;
      }
    } catch {
      /* ignore */
    }
  }, []);

  function setLang(l: Lang) {
    setLangState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
      document.documentElement.lang = l;
    } catch {
      /* ignore */
    }
  }

  function t(key: string) {
    return translations[lang]?.[key] ?? translations.en[key] ?? key;
  }

  return (
    <I18nCtx.Provider value={{ lang, setLang, t }}>
      <AutoTranslator lang={lang} />
      {children}
    </I18nCtx.Provider>
  );
}

function AutoTranslator({ lang }: { lang: Lang }) {
  useAutoTranslate(lang);
  return null;
}

export function useT() {
  const ctx = useContext(I18nCtx);
  if (!ctx) {
    // Allow components rendered outside the provider (SSR fallbacks) to
    // still call t() — they'll just get English.
    return {
      lang: "en" as Lang,
      setLang: () => {},
      t: (k: string) => translations.en[k] ?? k,
    };
  }
  return ctx;
}

export function LanguageSwitcher({
  variant = "default",
}: {
  variant?: "default" | "compact";
}) {
  const { lang, setLang } = useT();

  if (variant === "compact") {
    return (
      <select
        value={lang}
        onChange={(e) => setLang(e.target.value as Lang)}
        aria-label="Language"
        data-no-translate
        className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-800 dark:text-slate-200 focus:border-indigo-500 focus:outline-none"
      >
        {LANGS.map((l) => (
          <option key={l.code} value={l.code} data-no-translate>
            {l.native}
          </option>
        ))}
      </select>
    );
  }

  return (
    <div
      data-no-translate
      className="inline-flex rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 p-1 text-xs"
    >
      {LANGS.map((l) => (
        <button
          key={l.code}
          type="button"
          onClick={() => setLang(l.code)}
          data-no-translate
          className={`rounded-md px-3 py-1 transition ${
            lang === l.code
              ? "bg-indigo-100 dark:bg-indigo-950 text-indigo-800"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          }`}
        >
          {l.native}
        </button>
      ))}
    </div>
  );
}
