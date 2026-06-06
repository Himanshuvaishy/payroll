"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, clearAtsToken } from "@/lib/api";

type Profile = {
  id?: number;
  headline?: string | null;
  bio?: string | null;
  resume_url?: string | null;
  profile_pic_url?: string | null;
  skills?: string[] | null;
  languages?: string[] | null;
  years_experience?: number | null;
  location_city_other?: string | null;
  location_city?: { id: number; name: string } | null;
};

function arrToCsv(arr?: string[] | null): string {
  if (!arr || arr.length === 0) return "";
  return arr.join(", ");
}

function csvToArr(csv: string): string[] {
  return csv
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export default function CandidateProfilePage() {
  const router = useRouter();

  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const [headline, setHeadline] = useState("");
  const [bio, setBio] = useState("");
  const [skills, setSkills] = useState("");
  const [languages, setLanguages] = useState("");
  const [yearsExperience, setYearsExperience] = useState("");
  const [locationCity, setLocationCity] = useState("");

  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ data: Profile }>("/ats/candidate/profile")
      .then((r) => {
        const p = r.data;
        setProfile(p);
        setHeadline(p.headline || "");
        setBio(p.bio || "");
        setSkills(arrToCsv(p.skills));
        setLanguages(arrToCsv(p.languages));
        setYearsExperience(p.years_experience != null ? String(p.years_experience) : "");
        setLocationCity(p.location_city?.name || p.location_city_other || "");
      })
      .catch((e: unknown) => {
        const err = e as { body?: { error?: string }; message?: string };
        setError(err?.body?.error || err?.message || "Could not load your profile");
      })
      .finally(() => setLoading(false));
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const yearsNum = yearsExperience.trim() ? Number(yearsExperience) : null;
      const r = await api<{ data: Profile }>("/ats/candidate/profile", {
        method: "PUT",
        body: {
          headline: headline.trim() || null,
          bio: bio.trim() || null,
          skills: csvToArr(skills),
          languages: csvToArr(languages),
          years_experience: yearsNum,
          location_city_other: locationCity.trim() || null,
        },
      });
      setProfile(r.data);
      setSuccess("Profile saved");
      setTimeout(() => setSuccess(null), 3000);
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Could not save your profile");
    } finally {
      setSaving(false);
    }
  }

  async function uploadResume(file: File) {
    setUploading(true);
    setError(null);
    setSuccess(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await api<{ url: string }>("/ats/candidate/profile/resume", {
        method: "POST",
        body: fd,
      });
      setProfile((p) => (p ? { ...p, resume_url: r.url } : { resume_url: r.url }));
      setSuccess("Resume uploaded");
      setTimeout(() => setSuccess(null), 3000);
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Could not upload your resume");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function signOut() {
    clearAtsToken();
    router.replace("/ats");
  }

  if (loading) return <div className="text-sm text-slate-500">Loading…</div>;

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Profile</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          The more we know about you, the better we can match you with roles.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-900/20 p-3 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-900/20 p-3 text-sm text-emerald-800 dark:text-emerald-200">
          ✓ {success}
        </div>
      )}

      {/* Resume */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Resume</h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          PDF or DOCX. We attach this to every application.
        </p>
        {profile?.resume_url && (
          <div className="mt-3 text-sm">
            <a
              href={profile.resume_url}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              📎 View current resume
            </a>
          </div>
        )}
        <div className="mt-3">
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.doc,.docx,application/pdf"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadResume(f);
            }}
            disabled={uploading}
            className="block text-sm text-slate-700 dark:text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-600 file:text-white file:px-3 file:py-1.5 file:text-xs file:font-semibold hover:file:bg-indigo-700"
          />
          {uploading && (
            <div className="mt-2 text-xs text-slate-500">Uploading…</div>
          )}
        </div>
      </div>

      {/* Profile fields */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">About you</h2>

        <Field label="Headline" value={headline} onChange={setHeadline} placeholder="e.g. Pastry chef · 4 years experience" />

        <label className="block">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Short bio
          </span>
          <textarea
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            rows={4}
            placeholder="Tell us about your experience and what you're looking for."
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field
            label="Skills (comma-separated)"
            value={skills}
            onChange={setSkills}
            placeholder="baking, plating, food safety"
          />
          <Field
            label="Languages (comma-separated)"
            value={languages}
            onChange={setLanguages}
            placeholder="Hindi, English"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field
            label="Years of experience"
            value={yearsExperience}
            onChange={setYearsExperience}
            type="number"
            placeholder="4"
          />
          <Field
            label="Current city"
            value={locationCity}
            onChange={setLocationCity}
            placeholder="e.g. Mumbai"
          />
        </div>

        <button
          onClick={save}
          disabled={saving}
          className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-bold shadow-sm transition disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save profile"}
        </button>
      </div>

      <div className="pt-2">
        <button
          onClick={signOut}
          className="text-sm text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition"
        >
          ↪ Sign out
        </button>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      />
    </label>
  );
}
