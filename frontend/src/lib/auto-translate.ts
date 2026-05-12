"use client";

import { useEffect, useRef } from "react";
import { api } from "./api";
import { type Lang } from "./i18n";

// Bumped from v2 → v3 to evict caches that may have stored failed
// identity translations from before the server-side cache existed.
const CACHE_PREFIX = "i18n_auto_v3_";
const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "INPUT",
  "TEXTAREA",
  "CODE",
  "PRE",
  "NOSCRIPT",
]);

// Pure-data strings we shouldn't translate: numbers, currency, dates, codes
const PURE_DATA = /^[\s\d.,₹$%@:\-+/()_\[\]<>•·→←↑↓✓✗★☆₹0-9]*$/;

function loadCache(lang: Lang): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_PREFIX + lang) || "{}");
  } catch {
    return {};
  }
}

function saveCache(lang: Lang, cache: Record<string, string>) {
  try {
    localStorage.setItem(CACHE_PREFIX + lang, JSON.stringify(cache));
  } catch {
    /* quota exceeded — just drop */
  }
}

type CacheRef = { lang: Lang; cache: Record<string, string>; pending: Set<string>; inflight: Promise<void> | null };

function shouldSkip(text: string): boolean {
  const t = text.trim();
  if (t.length < 2) return true;
  if (PURE_DATA.test(t)) return true;
  // Skip strings that look like file paths, URLs, or email
  if (/^(https?:\/\/|\/uploads\/|[\w.+-]+@[\w-]+\.)/.test(t)) return true;
  return false;
}

function collectTextNodes(): { node: Text; original: string }[] {
  const out: { node: Text; original: string }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

  let node: Node | null;
  while ((node = walker.nextNode())) {
    const tn = node as Text;
    const parent = tn.parentElement;
    if (!parent) continue;
    if (SKIP_TAGS.has(parent.tagName)) continue;
    if (parent.closest("[data-no-translate]")) continue;
    if (parent.closest("[data-i18n-translated]")) {
      // Already translated — skip (parent stamped)
      continue;
    }

    const raw = tn.nodeValue || "";
    const original = raw.trim();
    if (shouldSkip(original)) continue;

    out.push({ node: tn, original });
  }

  return out;
}

async function fetchMissing(target: Lang, missing: string[]): Promise<Record<string, string>> {
  if (missing.length === 0) return {};
  try {
    // auth: false — /translate is a public endpoint and we run on
    // unauthenticated pages too (login / register). If we sent auth:true
    // and the user has no token, the api helper redirects to /login on
    // 401, which kicks off an infinite refresh loop with the language
    // switcher.
    const r = await api<{
      translations: Record<string, string>;
      error?: string;
    }>("/translate", { method: "POST", body: { texts: missing, target }, auth: false });

    // If the backend signals an error (rate limit, no API key, etc.) it
    // returns identity mappings (text → same text). We must NOT cache
    // those — otherwise a one-time failure permanently locks the string
    // to English. Drop identity pairs from the result so they get retried
    // on the next request / page load.
    if (r.error) {
      const filtered: Record<string, string> = {};
      for (const [k, v] of Object.entries(r.translations || {})) {
        if (v && v !== k) filtered[k] = v;
      }
      return filtered;
    }
    return r.translations || {};
  } catch {
    return {};
  }
}

function applyToNode(
  text: Text,
  original: string,
  translation: string
) {
  if (!translation || translation === original) return;
  const raw = text.nodeValue || "";
  // preserve leading/trailing whitespace
  const leading = raw.match(/^\s*/)?.[0] ?? "";
  const trailing = raw.match(/\s*$/)?.[0] ?? "";
  text.nodeValue = leading + translation + trailing;
  if (text.parentElement) {
    text.parentElement.setAttribute("data-i18n-translated", "1");
    // Stash the original so we can revert when the user picks a different
    // language. Without this, the DOM no longer has the English text to
    // look up in the new language's translation map.
    if (!text.parentElement.hasAttribute("data-i18n-original")) {
      text.parentElement.setAttribute("data-i18n-original", original);
    }
  }
}

// Walk the DOM and put English back into every previously translated node.
// Called whenever the user changes language, before applying the new one.
function revertAllToOriginal() {
  const els = Array.from(
    document.querySelectorAll<HTMLElement>("[data-i18n-translated]")
  );
  for (const el of els) {
    const original = el.getAttribute("data-i18n-original");
    if (original) {
      // Find the first non-empty text node inside this element and rewrite
      // it back to the original. We only stamped one original per parent,
      // matching the single text node that was translated.
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          const raw = child.nodeValue || "";
          if (raw.trim().length === 0) continue;
          const leading = raw.match(/^\s*/)?.[0] ?? "";
          const trailing = raw.match(/\s*$/)?.[0] ?? "";
          child.nodeValue = leading + original + trailing;
          break;
        }
      }
    }
    el.removeAttribute("data-i18n-translated");
    el.removeAttribute("data-i18n-original");
  }
}

export function useAutoTranslate(lang: Lang) {
  const cacheRef = useRef<CacheRef>({ lang, cache: {}, pending: new Set(), inflight: null });
  const observerRef = useRef<MutationObserver | null>(null);

  useEffect(() => {
    // Reset cache pointer when language changes
    cacheRef.current = { lang, cache: loadCache(lang), pending: new Set(), inflight: null };

    // Whenever the language changes (including switching FROM one
    // non-English language TO another), put the DOM back to its original
    // English. Otherwise nodes already stamped `data-i18n-translated="1"`
    // would be skipped by `collectTextNodes`, and the new language would
    // only reach freshly-mounted components.
    revertAllToOriginal();

    if (lang === "en") {
      // English is the source — nothing more to translate.
      observerRef.current?.disconnect();
      observerRef.current = null;
      return;
    }

    let cancelled = false;
    let timer: number | null = null;

    async function run() {
      if (cancelled) return;
      const ref = cacheRef.current;

      const items = collectTextNodes();
      if (items.length === 0) return;

      // Determine which strings are missing from cache (and not already in-flight)
      const missing = new Set<string>();
      for (const { original } of items) {
        if (!ref.cache[original] && !ref.pending.has(original)) missing.add(original);
      }

      // Apply already-cached translations immediately
      for (const { node, original } of items) {
        const cached = ref.cache[original];
        if (cached) applyToNode(node, original, cached);
      }

      if (missing.size === 0) return;

      const toFetch = Array.from(missing);
      toFetch.forEach((t) => ref.pending.add(t));

      const fetched = await fetchMissing(lang, toFetch);
      if (cancelled) return;

      // Merge into cache
      for (const [k, v] of Object.entries(fetched)) {
        ref.cache[k] = v;
      }
      saveCache(lang, ref.cache);
      toFetch.forEach((t) => ref.pending.delete(t));

      // Re-collect & apply (DOM may have new nodes)
      const items2 = collectTextNodes();
      for (const { node, original } of items2) {
        const cached = ref.cache[original];
        if (cached) applyToNode(node, original, cached);
      }
    }

    function schedule() {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        void run();
      }, 80);
    }

    void run();

    // Re-run on any DOM mutation
    observerRef.current = new MutationObserver(() => schedule());
    observerRef.current.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, [lang]);
}
