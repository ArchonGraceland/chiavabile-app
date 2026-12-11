if (typeof window === "undefined") globalThis.window = globalThis;

/**
 * Escaping and URL guards for profile data rendered through innerHTML.
 * Everything that comes from a relay is untrusted.
 */

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ESC[ch]);
}

/** Escapes a value for use inside a single-quoted inline handler argument. */
export function jsArg(value) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Allows https and bounded image data URLs. Blocks javascript:, http: and
 * anything a browser might execute.
 */
export function safeImageUrl(value) {
  const url = String(value ?? "").trim();
  if (!url) return "";
  if (/^https:\/\/[^\s]+$/i.test(url)) return url;
  if (/^data:image\/(jpeg|png|webp|gif);base64,[a-z0-9+/=]+$/i.test(url)) return url;
  if (/^blob:https?:\/\/[^\s]+$/i.test(url)) return url;
  return "";
}

export function safeLinkUrl(value) {
  const url = String(value ?? "").trim();
  if (!url) return "";
  if (/^https:\/\/[^\s]+$/i.test(url)) return url;
  if (/^mailto:[^\s]+$/i.test(url)) return url;
  return "";
}

export function safeNpub(value) {
  return /^npub1[02-9ac-hj-np-z]{20,}$/i.test(String(value ?? "").trim()) ? String(value).trim() : "";
}

/** Coerces a value to a bounded integer. */
export function int(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

window.ChiavabileSanitize = { esc, jsArg, safeImageUrl, safeLinkUrl, safeNpub, int };
