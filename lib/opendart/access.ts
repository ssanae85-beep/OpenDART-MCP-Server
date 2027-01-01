import { createHash } from "crypto";

/**
 * Only the owner's connector may use this server.
 *
 * The address can't be kept secret: Vercel writes it into the public GitHub
 * repo's Website field on deploys. So the caller's DART key is checked
 * instead. This is the SHA-256 of that key, not the key — the key is 40 random
 * hex characters, so the hash can't be turned back into it.
 *
 * ALLOWED_KEY_SHA256 overrides it without a code change: one or more hashes
 * separated by commas, or "any" to accept every key (for your own deployment).
 */
const OWNER_KEY_SHA256 = "826d9bb0107b807dd5661cf77cb973b9702a88a23108954a4f37fd53b2e129dd";

/**
 * The caller's DART key: from the connector URL (?opendart_key=), or from a
 * request header, which keeps it out of the address and so out of screenshots
 * and logs. The URL wins when both are sent.
 */
export function keyFromRequest(req: Request): string | undefined {
  const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  return new URL(req.url).searchParams.get("opendart_key") || req.headers.get("x-api-key")?.trim() || bearer || undefined;
}

export function isAllowedKey(key: string | undefined): boolean {
  const allowed = (process.env.ALLOWED_KEY_SHA256?.trim() || OWNER_KEY_SHA256).toLowerCase();
  if (allowed === "any") return true;
  if (!key) return false;
  const hash = createHash("sha256").update(key).digest("hex");
  return allowed.split(",").some((h) => h.trim() === hash);
}
