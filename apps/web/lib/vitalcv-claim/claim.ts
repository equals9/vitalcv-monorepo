/**
 * Claim state machine + orchestration. Preview is not claim.
 *
 * Settled law (onboarding spec 2026-12-09, Front Door §9): claiming requires
 * identity proof at claim — never an NPPES match alone, never an emailed
 * link. Barebones CA PA-C claim = CA licence details (not in NPPES) + a
 * one-time code to an email/phone the clinician controls, with a step-up
 * identity proof required by policy before self-serve claiming opens
 * (IAL2-grade; founder review is the concierge-era path). Licence + code
 * alone is NOT IAL2, so the policy is explicit and has no permissive default.
 *
 * Every outside effect is a port. Nothing here sends email/SMS, calls a
 * board, or writes a database; an unwired port blocks the claim honestly
 * instead of faking success.
 */
import { isWellFormedNpi } from "./types";
import type { ConsentSummary, IsoDateTime } from "./types";

/* ------------------------------ ports ---------------------------------- */

export interface CaLicenceDetails {
  /** As entered; normalised before matching. Never logged in full. */
  licenceNumber: string;
  issuingState: string; // must be "CA" in this lane
  credential: string; // must be "PA-C" / "PA" in this lane
}

export type LicenceMatch =
  | { result: "matches_record"; sourceName: string; checkedAt: IsoDateTime }
  | { result: "mismatch" }
  | { result: "unavailable"; reason: string };

/** Checks entered licence details against the collected CA source record
 *  for this NPI. This gates a claim; it does not make VitalCV the
 *  verification layer for the record, and its result is never shown as a
 *  "verified licence" badge. */
export interface LicenceMatcher {
  match(npi: string, details: CaLicenceDetails): Promise<LicenceMatch>;
}

export type ContactChannel = { kind: "email" | "phone"; destination: string };

/** The provider owns the code. VitalCV never sees, stores, or logs it. */
export interface OneTimeCodeProvider {
  /** Sends a real code via the real provider, or throws. No fake sending. */
  issue(contact: ContactChannel): Promise<{ challengeId: string; expiresAt: IsoDateTime }>;
  check(challengeId: string, code: string): Promise<"correct" | "incorrect" | "expired">;
}

/** Step-up identity proof (certifying-body sign-in / ID check / founder
 *  review in the concierge era). Required when policy says so. */
export interface IdentityProofProvider {
  status(input: { userId: string; npi: string }): Promise<"satisfied" | "required" | "failed">;
}

export interface ExistingClaim { clinicianId: string; userId: string; claimedAt: IsoDateTime }

export interface ClaimRegistry {
  findByNpi(npi: string): Promise<ExistingClaim | null>;
  findByUserId(userId: string): Promise<(ExistingClaim & { npi: string }) | null>;
  /** MUST be atomic (unique constraint on npi). Returns "conflict" if a
   *  concurrent claim won the race — the loser is blocked, never merged. */
  createAtomically(input: {
    npi: string; userId: string;
    /** Absent only on the founder-concierge path: a claim can reach manual
     *  review before any contact channel was collected, and the founder
     *  holds the clinician's contact out of band. Never invent one. */
    contact?: ContactChannel;
    consent: ConsentSummary; claimedAt: IsoDateTime;
  }): Promise<{ result: "created"; clinicianId: string } | { result: "conflict"; existing: ExistingClaim }>;
}

/** Notifies the existing owner of a duplicate attempt. The attempter never
 *  learns the owner's contact details. */
export interface OwnerNotifier {
  duplicateClaimAttempt(input: { existing: ExistingClaim; npi: string; at: IsoDateTime }): Promise<void>;
}

export interface AuditLog {
  append(event: ClaimAuditEvent): Promise<void>;
}
export interface ClaimAuditEvent {
  at: IsoDateTime;
  npi: string;
  userId: string;
  event:
    | "claim_started" | "licence_mismatch" | "licence_unavailable"
    | "code_issued" | "code_incorrect" | "code_expired" | "code_locked"
    | "step_up_required" | "duplicate_blocked" | "duplicate_owner_notified"
    | "duplicate_notify_failed" | "claimed" | "rejected"
    | "operator_approved" | "operator_rejected" | "operator_denied";
  /** Safe detail only: never licence numbers, codes, or destinations. */
  detail?: string;
}

export interface ClaimPolicy {
  mode: "concierge" | "self_serve";
  /** Must be true for self_serve (enforced). In concierge mode the step-up
   *  provider is founder review; set true there too unless Chris rules a
   *  narrower hand-held exception in writing. */
  requireStepUp: boolean;
  maxCodeAttempts: number;
  consentVersion: string;
}

/** Who may act as a founder-concierge operator (Chris, reviewing by hand).
 *  Injected, never hard-coded. Absent port = nobody is an operator:
 *  operator decisions fail closed. */
export interface OperatorChecker {
  isOperator(userId: string): Promise<boolean> | boolean;
}

export interface ClaimDeps {
  registry: ClaimRegistry;
  /** Optional on purpose: without it, operatorDecision always refuses. */
  operators?: OperatorChecker;
  licence: LicenceMatcher;
  codes: OneTimeCodeProvider;
  identityProof: IdentityProofProvider;
  notifier: OwnerNotifier;
  audit: AuditLog;
  now: () => Date;
  policy: ClaimPolicy;
}

/* --------------------------- state machine ----------------------------- */

export type ClaimState =
  | { status: "preview"; npi: string }
  | { status: "licence_pending"; npi: string; userId: string }
  | { status: "code_pending"; npi: string; userId: string; contact: ContactChannel;
      challengeId: string; expiresAt: IsoDateTime; attemptsLeft: number }
  | { status: "step_up_required"; npi: string; userId: string; contact: ContactChannel }
  | { status: "manual_review"; npi: string; userId: string; reason: string }
  | { status: "claimed"; npi: string; clinicianId: string; consent: ConsentSummary }
  | { status: "blocked_duplicate"; npi: string; disputeHref: string }
  | { status: "rejected"; npi: string; reason: string };

export type ClaimEvent =
  | { type: "START"; userId: string }
  | { type: "LICENCE_MATCHED"; contact: ContactChannel; challengeId: string; expiresAt: IsoDateTime; attemptsLeft: number }
  | { type: "LICENCE_UNAVAILABLE"; reason: string }
  | { type: "CODE_INCORRECT" }
  | { type: "CODE_CORRECT_NEEDS_STEP_UP" }
  | { type: "CLAIMED"; clinicianId: string; consent: ConsentSummary }
  | { type: "OPERATOR_APPROVE"; clinicianId: string; consent: ConsentSummary }
  | { type: "DUPLICATE" }
  | { type: "REJECT"; reason: string };

const TERMINAL = new Set(["claimed", "blocked_duplicate", "rejected"]);

/** Pure transition function. Illegal transitions return the state unchanged
 *  with `ok:false` — callers must not paper over them. */
export function transition(
  s: ClaimState, e: ClaimEvent,
): { ok: boolean; state: ClaimState } {
  if (TERMINAL.has(s.status)) return { ok: false, state: s };
  if (e.type === "DUPLICATE")
    return { ok: true, state: { status: "blocked_duplicate", npi: s.npi, disputeHref: "/claim/dispute" } };
  if (e.type === "REJECT") return { ok: true, state: { status: "rejected", npi: s.npi, reason: e.reason } };
  switch (s.status) {
    case "preview":
      return e.type === "START"
        ? { ok: true, state: { status: "licence_pending", npi: s.npi, userId: e.userId } }
        : { ok: false, state: s };
    case "licence_pending":
      if (e.type === "LICENCE_MATCHED")
        return { ok: true, state: { status: "code_pending", npi: s.npi, userId: s.userId,
          contact: e.contact, challengeId: e.challengeId, expiresAt: e.expiresAt, attemptsLeft: e.attemptsLeft } };
      if (e.type === "LICENCE_UNAVAILABLE")
        return { ok: true, state: { status: "manual_review", npi: s.npi, userId: s.userId, reason: e.reason } };
      return { ok: false, state: s };
    case "code_pending":
      if (e.type === "CODE_INCORRECT")
        return s.attemptsLeft <= 1
          ? { ok: true, state: { status: "rejected", npi: s.npi, reason: "Too many incorrect codes. Start again later." } }
          : { ok: true, state: { ...s, attemptsLeft: s.attemptsLeft - 1 } };
      if (e.type === "CODE_CORRECT_NEEDS_STEP_UP")
        return { ok: true, state: { status: "step_up_required", npi: s.npi, userId: s.userId, contact: s.contact } };
      if (e.type === "CLAIMED")
        return { ok: true, state: { status: "claimed", npi: s.npi, clinicianId: e.clinicianId, consent: e.consent } };
      return { ok: false, state: s };
    case "step_up_required":
      return e.type === "CLAIMED"
        ? { ok: true, state: { status: "claimed", npi: s.npi, clinicianId: e.clinicianId, consent: e.consent } }
        : { ok: false, state: s };
    case "manual_review":
      // Founder-concierge exit: an operator approval carries the same
      // clinicianId + consent summary every other claimed transition does.
      // REJECT (operator rejection) and DUPLICATE are handled above.
      return e.type === "OPERATOR_APPROVE"
        ? { ok: true, state: { status: "claimed", npi: s.npi, clinicianId: e.clinicianId, consent: e.consent } }
        : { ok: false, state: s };
    default:
      return { ok: false, state: s };
  }
}

/* ---------------------------- orchestration ---------------------------- */

export function normaliseLicenceNumber(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]/g, "");
}

function validContact(c: ContactChannel): boolean {
  return c.kind === "email"
    ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.destination)
    : /^\+?[1-9]\d{7,14}$/.test(c.destination.replace(/[\s()-]/g, ""));
}

export class ClaimService {
  private d: ClaimDeps;
  constructor(deps: ClaimDeps) {
    if (deps.policy.mode === "self_serve" && !deps.policy.requireStepUp)
      throw new Error("Self-serve claiming requires step-up identity proof (IAL2-grade). Licence + code alone is not enough.");
    this.d = deps;
  }

  private async blockDuplicate(s: ClaimState, userId: string, existing: ExistingClaim): Promise<ClaimState> {
    const at = this.d.now().toISOString();
    await this.d.audit.append({ at, npi: s.npi, userId, event: "duplicate_blocked" });
    try {
      await this.d.notifier.duplicateClaimAttempt({ existing, npi: s.npi, at });
      await this.d.audit.append({ at, npi: s.npi, userId, event: "duplicate_owner_notified" });
    } catch {
      // Notification failure never unblocks the claim; it is logged for follow-up.
      await this.d.audit.append({ at, npi: s.npi, userId, event: "duplicate_notify_failed" });
    }
    return transition(s, { type: "DUPLICATE" }).state;
  }

  /** Preview → claim attempt. Requires a signed-in user (see auth.ts);
   *  an NPI by itself gets a preview and nothing else. */
  async start(npi: string, userId: string): Promise<ClaimState> {
    if (!isWellFormedNpi(npi)) return { status: "rejected", npi, reason: "That NPI is not well-formed." };
    if (!userId) return { status: "rejected", npi, reason: "Sign in first. An NPI alone never opens an account here." };
    const s = transition({ status: "preview", npi }, { type: "START", userId }).state;
    const existing = await this.d.registry.findByNpi(npi);
    if (existing) return this.blockDuplicate(s, userId, existing);
    await this.d.audit.append({ at: this.d.now().toISOString(), npi, userId, event: "claim_started" });
    return s;
  }

  async submitLicence(
    s: ClaimState, details: CaLicenceDetails, contact: ContactChannel, consentAccepted: boolean,
  ): Promise<ClaimState> {
    if (s.status !== "licence_pending") return s;
    const reject = async (reason: string) => {
      await this.d.audit.append({ at: this.d.now().toISOString(), npi: s.npi, userId: s.userId, event: "rejected", detail: reason });
      return transition(s, { type: "REJECT", reason }).state;
    };
    if (!consentAccepted) return reject("Consent was not accepted.");
    if (details.issuingState.toUpperCase() !== "CA" || !["PA-C", "PA"].includes(details.credential.toUpperCase()))
      return reject("This claim path is for California PA-Cs only.");
    if (!normaliseLicenceNumber(details.licenceNumber)) return reject("Enter your CA licence number.");
    if (!validContact(contact)) return reject("Enter an email or phone you control.");

    const match = await this.d.licence.match(s.npi, { ...details, licenceNumber: normaliseLicenceNumber(details.licenceNumber) });
    if (match.result === "mismatch") {
      await this.d.audit.append({ at: this.d.now().toISOString(), npi: s.npi, userId: s.userId, event: "licence_mismatch" });
      // Deliberately unspecific: do not teach an attacker which field was wrong.
      return transition(s, { type: "REJECT", reason: "Those licence details do not match this record." }).state;
    }
    if (match.result === "unavailable") {
      await this.d.audit.append({ at: this.d.now().toISOString(), npi: s.npi, userId: s.userId, event: "licence_unavailable" });
      return transition(s, { type: "LICENCE_UNAVAILABLE", reason: match.reason }).state;
    }
    const challenge = await this.d.codes.issue(contact); // real provider or it throws
    await this.d.audit.append({ at: this.d.now().toISOString(), npi: s.npi, userId: s.userId, event: "code_issued", detail: contact.kind });
    return transition(s, { type: "LICENCE_MATCHED", contact, ...challenge,
      attemptsLeft: this.d.policy.maxCodeAttempts }).state;
  }

  async submitCode(s: ClaimState, code: string): Promise<ClaimState> {
    if (s.status !== "code_pending") return s;
    const at = this.d.now().toISOString();
    if (this.d.now() > new Date(s.expiresAt)) {
      await this.d.audit.append({ at, npi: s.npi, userId: s.userId, event: "code_expired" });
      return transition(s, { type: "REJECT", reason: "That code expired. Start again." }).state;
    }
    const result = await this.d.codes.check(s.challengeId, code);
    if (result !== "correct") {
      await this.d.audit.append({ at, npi: s.npi, userId: s.userId,
        event: result === "expired" ? "code_expired" : s.attemptsLeft <= 1 ? "code_locked" : "code_incorrect" });
      return result === "expired"
        ? transition(s, { type: "REJECT", reason: "That code expired. Start again." }).state
        : transition(s, { type: "CODE_INCORRECT" }).state;
    }
    if (this.d.policy.requireStepUp) {
      const proof = await this.d.identityProof.status({ userId: s.userId, npi: s.npi });
      if (proof === "failed") return transition(s, { type: "REJECT", reason: "Identity proof did not pass." }).state;
      if (proof === "required") {
        await this.d.audit.append({ at, npi: s.npi, userId: s.userId, event: "step_up_required" });
        return transition(s, { type: "CODE_CORRECT_NEEDS_STEP_UP" }).state;
      }
    }
    return this.finalise(s, s.contact);
  }

  /** Call after the step-up provider reports satisfied (server-side re-check). */
  async completeStepUp(s: ClaimState): Promise<ClaimState> {
    if (s.status !== "step_up_required") return s;
    const proof = await this.d.identityProof.status({ userId: s.userId, npi: s.npi });
    if (proof !== "satisfied") return s; // never trust a client claim of success
    return this.finalise(s, s.contact);
  }

  /** Founder-concierge decision on a claim waiting in manual review
   *  (Chris's Dec 17 sprint ruling: the founder reviews by hand; there is
   *  no self-serve identity partner in this path).
   *
   *  Fails closed: no operator port injected, or the caller is not on it,
   *  and the state is returned unchanged (the refusal itself is audited).
   *  Approval creates the claim through the same atomic registry write as
   *  every other path, so a race or an earlier claim still blocks as a
   *  duplicate and still notifies the existing owner. Audit detail carries
   *  no licence numbers, codes, or contact destinations — the decision and
   *  a plain reason only. */
  async operatorDecision(
    s: ClaimState,
    decision: { operatorUserId: string; approve: boolean; reason?: string },
  ): Promise<ClaimState> {
    if (s.status !== "manual_review") return s;
    const at = this.d.now().toISOString();
    const isOperator = this.d.operators
      ? await this.d.operators.isOperator(decision.operatorUserId)
      : false;
    if (!isOperator) {
      await this.d.audit.append({ at, npi: s.npi, userId: decision.operatorUserId,
        event: "operator_denied", detail: "Caller is not a claim operator." });
      return s;
    }
    if (!decision.approve) {
      const reason = decision.reason ?? "The founder review did not approve this claim.";
      await this.d.audit.append({ at, npi: s.npi, userId: decision.operatorUserId,
        event: "operator_rejected", detail: reason });
      return transition(s, { type: "REJECT", reason }).state;
    }
    const consent: ConsentSummary = {
      privateByDefault: true, matchesOn: false, sharedWith: [],
      consentVersion: this.d.policy.consentVersion, acceptedAt: at,
    };
    const created = await this.d.registry.createAtomically(
      { npi: s.npi, userId: s.userId, consent, claimedAt: at });
    if (created.result === "conflict") return this.blockDuplicate(s, s.userId, created.existing);
    await this.d.audit.append({ at, npi: s.npi, userId: decision.operatorUserId, event: "operator_approved" });
    await this.d.audit.append({ at, npi: s.npi, userId: s.userId, event: "claimed" });
    return transition(s, { type: "OPERATOR_APPROVE", clinicianId: created.clinicianId, consent }).state;
  }

  private async finalise(s: Extract<ClaimState, { userId: string }>, contact: ContactChannel): Promise<ClaimState> {
    const at = this.d.now().toISOString();
    const consent: ConsentSummary = {
      privateByDefault: true, matchesOn: false, sharedWith: [],
      consentVersion: this.d.policy.consentVersion, acceptedAt: at,
    };
    const created = await this.d.registry.createAtomically(
      { npi: s.npi, userId: s.userId, contact, consent, claimedAt: at });
    if (created.result === "conflict") return this.blockDuplicate(s, s.userId, created.existing);
    await this.d.audit.append({ at, npi: s.npi, userId: s.userId, event: "claimed" });
    return transition(s, { type: "CLAIMED", clinicianId: created.clinicianId, consent }).state;
  }
}
