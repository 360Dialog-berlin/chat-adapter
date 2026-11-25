import { createHmac, timingSafeEqual } from "node:crypto";

export const SIGNATURE_HEADER = "x-360dialog-signature";

/**
 * Check `x-360dialog-signature`: The hex HMAC-SHA256 of the raw body, keyed
 * with the platform secret. Pass the body exactly as received.
 */
export function isValidSignature(
  rawBody: string | Uint8Array,
  signature: string | null | undefined,
  secret: string
): boolean {
  if (!(signature && secret)) {
    return false;
  }
  const received = signature
    .trim()
    .replace(/^sha256=/i, "")
    .toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(received)) {
    return false;
  }
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(received, "hex"));
}
