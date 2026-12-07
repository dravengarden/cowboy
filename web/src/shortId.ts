const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

export const SHORT_ID_TIER_S = 6;
export const SHORT_ID_TIER_M = 8;
export const SHORT_ID_TIER_L = 10;

/** Encode the leading five-bit groups, most significant bit first (CR-13). */
export function encodeCrockfordBits(bytes: Uint8Array, len: number): string {
  if (!Number.isSafeInteger(len) || len < 0 || len * 5 > bytes.length * 8) {
    throw new RangeError("Invalid short ID length");
  }
  let body = "";
  let buffer = 0;
  let bits = 0;
  let offset = 0;
  for (let i = 0; i < len; i++) {
    if (bits < 5) {
      buffer = (buffer << 8) | bytes[offset++]!;
      bits += 8;
    }
    bits -= 5;
    body += ALPHABET[(buffer >> bits) & 31];
  }
  return body;
}

/** Opaque, non-secret entity ID; never use for authorization tokens. */
export function mintShortId(prefix: string, len: number): string {
  const bytes = new Uint8Array(Math.ceil((len * 5) / 8));
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    // Synthetic environments without Web Crypto: these IDs are not secrets.
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return `${prefix}-${encodeCrockfordBits(bytes, len)}`;
}

/** Tests the new shape only; legacy IDs remain valid for lookups. */
export function isShortId(value: string, prefix: string, len: number): boolean {
  const start = `${prefix}-`;
  if (!value.startsWith(start)) return false;
  const body = value.slice(start.length);
  return body.length === len && [...body].every((char) => ALPHABET.includes(char));
}
