/**
 * Per-submission consent: one named recipient, named fields, a pinned CV
 * version + content hash, an expiry, a revoke, and a view log.
 *
 * Laws encoded here:
 * - Private by default. Sharing a CV NEVER turns Matches, the Board, or a
 *   public CV on — grant functions cannot even see a visibility flag to flip,
 *   and grantInState returns the same visibility object it was given.
 * - Consent is to a seen object: granting requires the hash of the exact
 *   preview, and it must equal the hash being consented to. No pre-ticked
 *   anything: explicitConfirmation must be true, fields must be named.
 * - Purpose cannot drift silently. Narrowing is an edit; broadening
 *   (new section, longer duration, different purpose/recipient/version)
 *   is a NEW pending decision, never a mutation of old consent.
 * - Expired access stops by itself (effective status is computed, not
 *   dependent on a cron having run) and is loggable.
 * - Revoke says what it cannot claw back: copies already delivered.
 * - Clinicians free; employers pay only on start — stated on every sheet.
 */
import type { CvFieldSelection } from "../cv/model";

export const FEE_TRUTH =
  "Free for you, always. If an employer hires through VitalCV, the employer " +
  "pays a fee only when you actually start. You never pay.";

export interface Visibility { matchesOn: boolean; boardOn: boolean; publicCvOn: boolean }
export const PRIVATE_BY_DEFAULT: Visibility = { matchesOn: false, boardOn: false, publicCvOn: false };

export interface Recipient {
  id: string;
  organization: string;
  /** Named human or role where known; null stays unknown, never a logo. */
  namedHumanOrRole: string | null;
  /** How identity was checked; null = not checked, said plainly. */
  identityCheckedHow: string | null;
}

export type ConsentStatus = "pending_decision" | "granted" | "declined" | "revoked" | "expired";

export interface ConsentEvent {
  at: string;
  kind: "requested" | "granted" | "declined" | "narrowed" | "revoked" | "expired" | "delivered" | "viewed" | "view_denied";
  detail: string;
}

export interface ViewLogEntry { at: string; by: string; via: "share_link" | "submission" | "board" }

export interface Consent {
  id: string;
  clinicianId: string;
  recipient: Recipient;
  purpose: string;
  cvVersion: number;
  /** Hash of the exact field-selected CV view that was previewed. */
  cvContentHash: string;
  fields: CvFieldSelection;
  status: Exclude<ConsentStatus, "expired">;
  createdAt: string;
  grantedAt: string | null;
  expiresAt: string;
  revokedAt: string | null;
  deliveredAt: string | null;
  supersedesConsentId: string | null;
  events: ConsentEvent[];
  views: ViewLogEntry[];
}

export class ConsentError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

const ev = (at: string, kind: ConsentEvent["kind"], detail: string): ConsentEvent => ({ at, kind, detail });
const withEvent = (c: Consent, e: ConsentEvent, patch: Partial<Consent> = {}): Consent =>
  ({ ...c, ...patch, events: [...c.events, e] });

export interface RequestConsentInput {
  id: string; clinicianId: string; recipient: Recipient; purpose: string;
  cvVersion: number; cvContentHash: string; fields: CvFieldSelection;
  expiresAt: string; now: string; supersedesConsentId?: string | null;
}

export function requestConsent(i: RequestConsentInput): Consent {
  if (!i.fields.sections.length) throw new ConsentError("NO_FIELDS", "Name at least one CV section. Nothing is shared by default.");
  if (!i.purpose.trim()) throw new ConsentError("NO_PURPOSE", "Consent needs a stated purpose.");
  if (Date.parse(i.expiresAt) <= Date.parse(i.now)) throw new ConsentError("EXPIRY_PAST", "Expiry must be in the future.");
  return {
    id: i.id, clinicianId: i.clinicianId, recipient: i.recipient, purpose: i.purpose,
    cvVersion: i.cvVersion, cvContentHash: i.cvContentHash,
    fields: { sections: [...i.fields.sections], contactFields: [...i.fields.contactFields] },
    status: "pending_decision", createdAt: i.now, grantedAt: null,
    expiresAt: i.expiresAt, revokedAt: null, deliveredAt: null,
    supersedesConsentId: i.supersedesConsentId ?? null,
    events: [ev(i.now, "requested", `Share ${i.fields.sections.join(", ")} with ${i.recipient.organization} for ${i.purpose}, until ${i.expiresAt}.`)],
    views: [],
  };
}

export function grantConsent(c: Consent, opts: {
  now: string;
  /** Hash of the document actually rendered in the preview the clinician saw. */
  previewedContentHash: string;
  explicitConfirmation: boolean;
}): Consent {
  if (c.status !== "pending_decision") throw new ConsentError("NOT_PENDING", `Consent is ${c.status}; only a pending decision can be granted.`);
  if (!opts.explicitConfirmation) throw new ConsentError("NOT_CONFIRMED", "No pre-ticked consent: the clinician must confirm in complete words.");
  if (opts.previewedContentHash !== c.cvContentHash)
    throw new ConsentError("PREVIEW_MISMATCH", "The previewed document is not the document in this consent. Re-preview, then decide.");
  if (Date.parse(c.expiresAt) <= Date.parse(opts.now)) throw new ConsentError("EXPIRY_PAST", "This consent already expired before it was granted.");
  return withEvent(c, ev(opts.now, "granted", `Granted to ${c.recipient.organization} until ${c.expiresAt}. ${FEE_TRUTH}`),
    { status: "granted", grantedAt: opts.now });
}

export function declineConsent(c: Consent, now: string): Consent {
  if (c.status !== "pending_decision") throw new ConsentError("NOT_PENDING", `Consent is ${c.status}.`);
  return withEvent(c, ev(now, "declined", "Declined by the clinician. Nothing was sent."), { status: "declined" });
}

/** Computed, so expiry works even if no job has run yet. */
export function effectiveStatus(c: Consent, now: string): ConsentStatus {
  if (c.status === "granted" && Date.parse(now) >= Date.parse(c.expiresAt)) return "expired";
  return c.status;
}

export const isActive = (c: Consent, now: string): boolean => effectiveStatus(c, now) === "granted";

/** Materialize the expiry into the ledger (idempotent) for Changes/history. */
export function expireIfDue(c: Consent, now: string): Consent {
  if (effectiveStatus(c, now) !== "expired" || c.events.some((e) => e.kind === "expired")) return c;
  return withEvent(c, ev(c.expiresAt, "expired", `Access for ${c.recipient.organization} expired and stopped automatically.`));
}

const isSubset = <T,>(a: T[], b: T[]) => a.every((x) => b.includes(x));

/** Narrowing only. Anything broader throws and must go through proposeBroaderConsent. */
export function narrowConsent(c: Consent, now: string, change: {
  fields?: CvFieldSelection; expiresAt?: string;
}): Consent {
  if (!isActive(c, now)) throw new ConsentError("NOT_ACTIVE", "Only active consent can be narrowed.");
  const fields = change.fields ?? c.fields;
  const expiresAt = change.expiresAt ?? c.expiresAt;
  if (!fields.sections.length) throw new ConsentError("NO_FIELDS", "Narrowing to nothing is a revoke — use Revoke so the ledger says so.");
  if (!isSubset(fields.sections, c.fields.sections) || !isSubset(fields.contactFields, c.fields.contactFields)
      || Date.parse(expiresAt) > Date.parse(c.expiresAt))
    throw new ConsentError("BROADENING", "That widens access. Wider access is a new decision, never an edit to old consent.");
  return withEvent(c, ev(now, "narrowed", `Narrowed to ${fields.sections.join(", ")} until ${expiresAt}.`),
    { fields: { sections: [...fields.sections], contactFields: [...fields.contactFields] }, expiresAt });
}

export function proposeBroaderConsent(c: Consent, i: Omit<RequestConsentInput, "clinicianId" | "supersedesConsentId">): Consent {
  return requestConsent({ ...i, clinicianId: c.clinicianId, supersedesConsentId: c.id });
}

export function revokeConsent(c: Consent, now: string): { consent: Consent; cannotClawBack: string | null } {
  if (c.status === "revoked" || c.status === "declined") throw new ConsentError("ALREADY_CLOSED", `Consent is already ${c.status}.`);
  const cannotClawBack = c.deliveredAt
    ? `A copy was delivered to ${c.recipient.organization} on ${c.deliveredAt.slice(0, 10)}. Revoking stops all further access here; it cannot recall that copy.`
    : null;
  return {
    consent: withEvent(c, ev(now, "revoked", cannotClawBack ?? "Revoked. Nothing had been delivered."),
      { status: "revoked", revokedAt: now }),
    cannotClawBack,
  };
}

/** The gate every send/view passes. Pins recipient AND exact CV content. */
export function assertConsentCovers(c: Consent, now: string, use: {
  recipientId: string; cvContentHash: string;
}): void {
  if (!isActive(c, now)) throw new ConsentError("NOT_ACTIVE", `Consent is ${effectiveStatus(c, now)}. Nothing moves.`);
  if (use.recipientId !== c.recipient.id) throw new ConsentError("WRONG_RECIPIENT", "This consent names a different recipient.");
  if (use.cvContentHash !== c.cvContentHash)
    throw new ConsentError("VERSION_CHANGED", "The CV changed since consent. The clinician consented to a specific document — ask again for this one.");
}

export function recordDelivery(c: Consent, now: string, cvContentHash: string): Consent {
  assertConsentCovers(c, now, { recipientId: c.recipient.id, cvContentHash });
  return withEvent(c, ev(now, "delivered", `Delivered CV v${c.cvVersion} to ${c.recipient.organization}.`),
    { deliveredAt: c.deliveredAt ?? now });
}

export function recordView(c: Consent, view: ViewLogEntry): Consent {
  if (!isActive(c, view.at))
    return withEvent(c, ev(view.at, "view_denied", `View denied (${effectiveStatus(c, view.at)}).`));
  return { ...withEvent(c, ev(view.at, "viewed", `Viewed by ${view.by} via ${view.via}.`)),
    views: [...c.views, view] };
}

export interface SharingState { visibility: Visibility; consents: Consent[] }

/** Granting a share returns visibility untouched — same object, provably. */
export function grantInState(s: SharingState, consentId: string, opts: Parameters<typeof grantConsent>[1]): SharingState {
  return {
    visibility: s.visibility,
    consents: s.consents.map((c) => (c.id === consentId ? grantConsent(c, opts) : c)),
  };
}

/** One stop: board/matches/public off, every revocable share revoked, losses named. */
export function emergencyStop(s: SharingState, now: string): { state: SharingState; stopped: string[]; cannotRecall: string[] } {
  const stopped: string[] = [], cannotRecall: string[] = [];
  const consents = s.consents.map((c) => {
    if (!isActive(c, now) && c.status !== "pending_decision") return expireIfDue(c, now);
    const r = revokeConsent(c, now);
    stopped.push(`${c.recipient.organization} (${c.purpose})`);
    if (r.cannotClawBack) cannotRecall.push(r.cannotClawBack);
    return r.consent;
  });
  if (s.visibility.matchesOn) stopped.push("Matches");
  if (s.visibility.boardOn) stopped.push("Board");
  if (s.visibility.publicCvOn) stopped.push("Public CV");
  return { state: { visibility: { ...PRIVATE_BY_DEFAULT }, consents }, stopped, cannotRecall };
}

export function whoCanSeeMe(s: SharingState, now: string): {
  summary: string;
  active: { consent: Consent; lastView: ViewLogEntry | null }[];
  pending: Consent[];
} {
  const active = s.consents.filter((c) => isActive(c, now))
    .map((consent) => ({ consent, lastView: consent.views.at(-1) ?? null }));
  const v = s.visibility;
  const summary = !active.length && !v.matchesOn && !v.boardOn && !v.publicCvOn
    ? "Private. Nothing shared, nothing sent. Matches off, Board off, no public CV."
    : `${active.length} active share${active.length === 1 ? "" : "s"}. Matches ${v.matchesOn ? "on" : "off"}, Board ${v.boardOn ? "on" : "off"}, public CV ${v.publicCvOn ? "on" : "off"}.`;
  return { summary, active, pending: s.consents.filter((c) => c.status === "pending_decision") };
}
