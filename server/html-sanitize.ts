/**
 * Lightweight, zero-dependency HTML sanitizer and draft hygiene helper.
 * Used before rendering email or draft HTML inside Paseo's sandboxed HtmlFrame.
 */

const STRIP_BLOCKS_RE =
  /<(script|style|iframe|object|embed|applet|form|input|button|select|textarea|meta|link|base|noscript|svg|math)\b[^>]*>[\s\S]*?<\/\1>/gi;

const STRIP_VOID_TAGS_RE =
  /<(meta|link|base|input|embed|object|iframe|script|style)\b[^>]*\/?>/gi;

const EVENT_ATTR_RE = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const JS_HREF_RE = /\s+(href|src|action|formaction)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi;

/** Remove remote tracking images (1x1 beacons or external http(s) imgs) to keep HtmlFrame privacy-safe under strict CSP. */
const REMOTE_IMG_RE = /<img\b[^>]*\bsrc\s*=\s*(?:"https?:\/\/[^"]*"|'https?:\/\/[^']*')[^>]*\/?>/gi;

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

export function sanitizeEmailHtml(raw: string | null | undefined): string | null {
  const input = (raw ?? "").trim();
  if (!input) return null;

  let cleaned = input
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(STRIP_BLOCKS_RE, "")
    .replace(STRIP_VOID_TAGS_RE, "")
    .replace(EVENT_ATTR_RE, "")
    .replace(JS_HREF_RE, "")
    .replace(REMOTE_IMG_RE, "")
    .trim();

  if (!cleaned) return null;
  // Cap very large email dumps to keep mobile frames snappy
  if (cleaned.length > 48000) {
    cleaned = `${cleaned.slice(0, 48000)}<p><em>(Truncated for preview)</em></p>`;
  }
  return cleaned;
}

export function extractPreviewUrls(text: string | null | undefined): string[] {
  if (!text) return [];
  const matches = text.match(/https?:\/\/[^\s<>)"'`]+/gi) ?? [];
  const scored: { url: string; score: number }[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const clean = raw.replace(/[.,;:!?]+$/, "");
    if (!clean || seen.has(clean)) continue;
    if (
      /(unsubscribe|tracking|doubleclick|fonts\.googleapis|w3\.org|schemas\.microsoft|google\.com\/url|safelinks\.protection)/i.test(
        clean,
      )
    ) {
      continue;
    }
    let pathname = "";
    try {
      pathname = new URL(clean).pathname;
    } catch {
      continue;
    }
    // Skip bare homepage links (e.g. email signature website URLs)
    if (!pathname || pathname === "/") continue;
    seen.add(clean);
    const highSignal =
      /(share\.|here\.now|docs\.google\.com|drive\.google\.com|canva\.com|figma\.com|github\.com|dropbox\.com|zoom\.us|meet\.google\.com)/i.test(
        clean,
      );
    scored.push({ url: clean, score: highSignal ? 0 : 1 });
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, 3).map((s) => s.url);
}

export interface HygieneRuleConfig {
  blockEmDash?: boolean;
  blockEmoji?: boolean;
  lowercaseTerms?: readonly string[];
}

export function checkDraftHygiene(
  text: string | null | undefined,
  rules?: HygieneRuleConfig,
): string[] {
  const raw = (text ?? "").trim();
  if (!raw || !rules) return [];
  const issues: string[] = [];
  if (rules.blockEmDash && raw.includes("\u2014")) {
    issues.push("Contains em dash");
  }
  if (rules.blockEmoji && EMOJI_RE.test(raw)) {
    issues.push("Contains emoji");
  }
  for (const term of rules.lowercaseTerms ?? []) {
    const clean = term.trim();
    if (!clean) continue;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}\\b`, "gi");
    const hits = raw.match(re) ?? [];
    if (hits.some((h) => h !== clean.toLowerCase() && h !== `${clean.toUpperCase()} INC`)) {
      issues.push(`Use lowercase "${clean.toLowerCase()}"`);
    }
  }
  return issues;
}
