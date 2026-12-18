/**
 * Share-link tokens, server-side only. 256 bits of randomness, shown once,
 * stored only as a SHA-256 hash (high-entropy token, so a fast hash is the
 * right tool; this is not a password). A token is bound to one consent and
 * can never outlive it — revoking or expiring the consent kills the link
 * even if the token row is never touched.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { sha256Hex } from "../shared/canonical";
import { ConsentError, effectiveStatus, isActive, type Consent } from "./ledger";

export interface ShareTokenRecord {
  id: string;
  consentId: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

export function issueShareToken(c: Consent, opts: {
  id: string; now: string;
  /** Optional earlier expiry; later than the consent is clamped, never honored. */
  expiresAt?: string;
}): { token: string; record: ShareTokenRecord } {
  if (!isActive(c, opts.now))
    throw new ConsentError("NOT_ACTIVE", `Consent is ${effectiveStatus(c, opts.now)}; no link can be minted for it.`);
  const token = `vcvs_${randomBytes(32).toString("base64url")}`;
  const wanted = opts.expiresAt ?? c.expiresAt;
  return {
    token,
    record: {
      id: opts.id, consentId: c.id, tokenHash: sha256Hex(token),
      createdAt: opts.now,
      expiresAt: Date.parse(wanted) < Date.parse(c.expiresAt) ? wanted : c.expiresAt,
      revokedAt: null, lastUsedAt: null,
    },
  };
}

export type TokenVerdict =
  | { ok: true }
  | { ok: false; reason: "bad_token" | "wrong_consent" | "token_revoked" | "token_expired" | "consent_not_active" };

export function verifyShareToken(
  presented: string, record: ShareTokenRecord, c: Consent, now: string,
): TokenVerdict {
  const a = Buffer.from(sha256Hex(presented), "hex");
  const b = Buffer.from(record.tokenHash, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "bad_token" };
  if (record.consentId !== c.id) return { ok: false, reason: "wrong_consent" };
  if (record.revokedAt) return { ok: false, reason: "token_revoked" };
  if (Date.parse(now) >= Date.parse(record.expiresAt)) return { ok: false, reason: "token_expired" };
  if (!isActive(c, now)) return { ok: false, reason: "consent_not_active" };
  return { ok: true };
}

export const revokeShareToken = (r: ShareTokenRecord, now: string): ShareTokenRecord =>
  ({ ...r, revokedAt: r.revokedAt ?? now });
export const touchShareToken = (r: ShareTokenRecord, now: string): ShareTokenRecord =>
  ({ ...r, lastUsedAt: now });
