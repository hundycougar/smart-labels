// Crockford Base32 alphabet excluding ambiguous characters I, L, O, U
export const SHORT_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const SHORT_CODE_LENGTH = 8;

const ALPHABET_REGEX = /^[0-9A-HJKMNP-TV-Z]{8}$/;

function randomByte(): number {
  const bytes = new Uint8Array(1);
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
    return bytes[0] ?? 0;
  }
  return Math.floor(Math.random() * 256);
}

/**
 * Generates an 8-character Crockford Base32 short code formatted as XXXX-XXXX.
 */
export function generateShortCode(): string {
  let raw = "";
  for (let i = 0; i < SHORT_CODE_LENGTH; i += 1) {
    // Rejection sampling avoids modulo bias (256 is divisible by 32, so direct mask is uniform)
    const idx = randomByte() & 31;
    raw += SHORT_CODE_ALPHABET.charAt(idx);
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

/**
 * Uppercases, strips whitespace/hyphens, substitutes common visual confusions
 * (I/L -> 1, O -> 0), validates length/alphabet, and formats as XXXX-XXXX.
 */
export function normalizeShortCode(input: string): string {
  const cleaned = input
    .trim()
    .toUpperCase()
    .replace(/[\s\-_]+/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");

  if (!ALPHABET_REGEX.test(cleaned)) {
    throw new Error(`Invalid short code: "${input}". Expected 8 Crockford Base32 characters.`);
  }

  return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}`;
}

/**
 * Builds the canonical HTTPS deep-link URL encoded inside a smart label QR code.
 */
export function buildLabelUrl(baseUrl: string, shortCode: string): string {
  const normalized = normalizeShortCode(shortCode);
  const trimmedBase = baseUrl.replace(/\/+$/, "");
  return `${trimmedBase}/l/${normalized}`;
}

/**
 * Extracts and normalizes a short code from a scanned QR URL (/l/XXXX-XXXX)
 * or direct manual input (XXXX-XXXX or XXXXXXXX). Returns null if invalid.
 */
export function parseLabelCodeFromInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Check for URL containing /l/<code>
  try {
    const parsedUrl = new URL(trimmed);
    const match = parsedUrl.pathname.match(/\/l\/([^/?#]+)/i);
    if (match?.[1]) {
      return normalizeShortCode(decodeURIComponent(match[1]));
    }
  } catch {
    // Not a full URL; fall through to raw path/code parsing
  }

  const pathMatch = trimmed.match(/(?:^|\/)l\/([^/?#]+)/i);
  const candidate = pathMatch?.[1] ?? trimmed;

  try {
    return normalizeShortCode(candidate);
  } catch {
    return null;
  }
}
