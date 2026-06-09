"use client";

import type { MouseEvent, ReactNode } from "react";

/**
 * Clickable phone number that opens WhatsApp Web / app with that
 * contact pre-loaded. Used across Pipeline / Applicants / Talent
 * Pool / applicant detail / Interviews so HR can WhatsApp the
 * candidate in one tap instead of copy-pasting the number.
 *
 * wa.me/<digits-only> opens the WhatsApp chat. Plus sign + spaces
 * get stripped — only the country code + number digits are sent.
 * Per Divya 2026-06-09.
 */
export function WhatsAppPhone({
  phone,
  size = "sm",
  showIcon = true,
  message,
}: {
  phone: string | null | undefined;
  // sm = compact for table rows; md = larger for detail headers.
  size?: "sm" | "md";
  showIcon?: boolean;
  // Optional pre-filled message — wa.me supports `?text=`. The
  // Pipeline page passes stage-aware templates ("Hi Bindla, your
  // trial is confirmed...") so HR doesn't have to retype the same
  // boilerplate twenty times a day. Other pages can pass plain
  // text or omit for a blank chat.
  message?: string | null;
}) {
  if (!phone) return null;

  // Strip everything that isn't a digit. wa.me rejects `+` / spaces.
  const digits = phone.replace(/\D/g, "");
  // If nothing usable left, render the raw text (no link) so we
  // don't ship a broken wa.me/ link.
  if (digits.length < 8) {
    return <span className="text-slate-500">{phone}</span>;
  }

  // ?text= must be URL-encoded — encodeURIComponent handles emoji,
  // newlines, and the `&` / `#` characters that would otherwise break
  // the query string.
  const text = message?.trim();
  const href = text
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${digits}`;
  const sizeCls =
    size === "md" ? "text-sm gap-1.5" : "text-xs gap-1";
  const iconSize = size === "md" ? 16 : 13;

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      onClick={(e: MouseEvent) => e.stopPropagation()}
      title={`Message ${phone} on WhatsApp`}
      className={`inline-flex items-center ${sizeCls} text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 hover:underline transition`}
    >
      {showIcon && <WaIcon size={iconSize} />}
      <span className="tabular-nums">{phone}</span>
    </a>
  );
}

// Inline SVG for the WhatsApp logo so we don't need an asset file.
// Brand colour is rendered via currentColor so it inherits from the
// parent text (emerald by default, but works in any context).
function WaIcon({ size }: { size: number }): ReactNode {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893A11.821 11.821 0 0 0 20.464 3.488" />
    </svg>
  );
}
