import { createHash } from "crypto";

/**
 * Only the owner's connector may use this server.
 *
 * The address can't be kept secret: Vercel writes it into the public GitHub
 * repo's Website field on deploys. So the key in the connector URL is checked
 * instead. This is the SHA-256 of that key, not the key — the key is 40 random
 * hex characters, so the hash can't be turned back into it.
 *
 * ALLOWED_KEY_SHA256 overrides it without a code change: one or more hashes
 * separated by commas, or "any" to accept every key (for your own deployment).
 */
const OWNER_KEY_SHA256 = "826d9bb0107b807dd5661cf77cb973b9702a88a23108954a4f37fd53b2e129dd";

export function isAllowedKey(key: string | undefined): boolean {
  const allowed = (process.env.ALLOWED_KEY_SHA256?.trim() || OWNER_KEY_SHA256).toLowerCase();
  if (allowed === "any") return true;
  if (!key) return false;
  const hash = createHash("sha256").update(key).digest("hex");
  return allowed.split(",").some((h) => h.trim() === hash);
}
