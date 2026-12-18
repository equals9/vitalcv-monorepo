/**
 * The Node, operator side: who claimed, who is stuck, what needs a human,
 * and connections made by hand.
 *
 * Laws encoded here:
 * - NO matching algorithm lives in this file. A connection exists only
 *   because a named operator linked a clinician to a real, sourced need and
 *   wrote why, in their own words. Specimen data is labelled and can never
 *   be submitted, started, or invoiced.
 * - Consent gate before outreach: submission requires active per-submission
 *   consent naming that recipient and that exact CV content. Automate the
 *   remembering, never the reaching out.
 * - Money appears only with agreed terms AND start evidence. Clinician fee
 *   is zero by construction; fee percent comes from the agreed terms passed
 *   in, never hardcoded pricing theatre. No start, no fee object at all.
 * - Stage owners always: licensure / credentialing / privileging / payer
 *   work is never dressed as Node work or a VitalCV speed claim.
 */
import { assertConsentCovers, type Consent } from "../consent/ledger";
import { addDays, datePart, daysBetween } from "../shared/dates";

/* ---------------- claimed / stuck / next actions ---------------- */

export interface ClinicianAdminInput {
  clinicianId: string;
  displayName: string;
  claimState: "preview_only" | "claim_started" | "claimed";
  claimStartedAt?: string | null;
  claimedAt?: string | null;
  lastActivityAt?: string | null;
  evidence: { complete: number; incomplete: number; drifted: number };
  overdueDeadlines: number;
  pendingConsentDecisions: number;
  specimen?: boolean;
}

export interface AdminQueueItem {
  clinicianId: string;
  displayName: string;
  state: "claimed" | "stuck" | "preview_only";
  stuckReasons: string[];
  nextAction: { label: string; owner: "chris" | "clinician" | "source" } | null;
  specimen: boolean;
}

export function deriveAdminQueue(
  inputs: ClinicianAdminInput[], today: string,
  thresholds: { claimStalledDays?: number; quietDays?: number } = {},
): AdminQueueItem[] {
  const claimStalled = thresholds.claimStalledDays ?? 3;
  const quiet = thresholds.quietDays ?? 14;
  return inputs.map((c): AdminQueueItem => {
    const reasons: string[] = [];
    let next: AdminQueueItem["nextAction"] = null;
    const age = (iso?: string | null) => iso ? daysBetween(datePart(iso), datePart(today)) : null;

    if (c.claimState === "claim_started" && (age(c.claimStartedAt) ?? 0) >= claimStalled) {
      reasons.push(`Claim started ${age(c.claimStartedAt)} days ago and never finished.`);
      next = { label: "Check where the claim stopped; fix the step, do not nudge blind.", owner: "chris" };
    }
    if (c.claimState === "claimed") {
      if (c.overdueDeadlines) {
        reasons.push(`${c.overdueDeadlines} overdue deadline${c.overdueDeadlines === 1 ? "" : "s"} on the record.`);
        next ??= { label: "Clinician renews with the named owner; VitalCV re-collects after.", owner: "clinician" };
      }
      if (c.evidence.drifted) {
        reasons.push(`${c.evidence.drifted} drifted line${c.evidence.drifted === 1 ? "" : "s"} — sources disagree.`);
        next ??= { label: "Review both values with the clinician; correction happens at the source.", owner: "source" };
      }
      if (c.pendingConsentDecisions) {
        reasons.push(`${c.pendingConsentDecisions} consent decision${c.pendingConsentDecisions === 1 ? "" : "s"} waiting.`);
        next ??= { label: "Waiting on the clinician. No outreach beyond the consented scope.", owner: "clinician" };
      }
      if ((age(c.lastActivityAt) ?? 0) >= quiet && c.evidence.incomplete) {
        reasons.push(`Quiet ${age(c.lastActivityAt)} days with ${c.evidence.incomplete} incomplete lines.`);
        next ??= { label: "One human check-in, by hand, if the relationship warrants it.", owner: "chris" };
      }
    }
    return {
      clinicianId: c.clinicianId, displayName: c.displayName,
      state: reasons.length ? "stuck" : c.claimState === "claimed" ? "claimed" : "preview_only",
      stuckReasons: reasons, nextAction: next, specimen: Boolean(c.specimen),
    };
  }).sort((a, b) =>
    (a.state === "stuck" ? 0 : 1) - (b.state === "stuck" ? 0 : 1) ||
    a.displayName.localeCompare(b.displayName));
}

/* ---------------- manual connections ---------------- */

export type ConnectionStage =
  | "identified" | "consent_needed" | "consented" | "submitted"
  | "in_conversation" | "offer" | "started" | "closed";

export const STAGE_OWNERS: Record<ConnectionStage, string> = {
  identified: "Node (Chris, by hand)", consent_needed: "Clinician",
  consented: "Node (Chris, by hand)", submitted: "Receiving organization",
  in_conversation: "Clinician and receiving organization",
  offer: "Clinician", started: "Employer — licensure, credentialing, privileging, and payer enrollment keep their own owners",
  closed: "Node",
};

export interface Commitment {
  id: string; who: string; promised: string; byWhen: string;
  state: "open" | "kept" | "changed" | "missed"; evidence: string | null;
}

export interface AgreedTerms {
  /** From the signed/agreed terms for THIS connection. Never a default. */
  feePercentOfBase: number;
  guaranteeDays: number;
  agreedAt: string;
  termsSource: string;
}

export interface Connection {
  id: string;
  clinicianId: string;
  need: { id: string; organizationId: string; organization: string; role: string; needSource: string };
  operatorId: string;
  /** Why Chris linked these two, in his words. The anti-algorithm field. */
  rationale: string;
  stage: ConnectionStage;
  stageSince: string;
  blocker: string | null;
  lastContactAt: string | null;
  nextHumanAction: string | null;
  consentId: string | null;
  terms: AgreedTerms | null;
  start: { startDate: string; baseCompCents: number; evidence: string; confirmedBy: string } | null;
  commitments: Commitment[];
  history: { at: string; detail: string }[];
  specimen: boolean;
}

export class OperatorError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

export function createManualConnection(i: {
  id: string; clinicianId: string; need: Connection["need"]; operatorId: string;
  rationale: string; now: string; nextHumanAction?: string | null; specimen?: boolean;
}): Connection {
  if (!i.operatorId.trim()) throw new OperatorError("NO_OPERATOR", "Connections are made by a named human.");
  if (!i.rationale.trim()) throw new OperatorError("NO_RATIONALE", "Write why, in your words. No score stands in for judgment.");
  if (!i.need.needSource.trim()) throw new OperatorError("NO_NEED_SOURCE", "A need without a source is a rumor, not a need.");
  return {
    id: i.id, clinicianId: i.clinicianId, need: i.need, operatorId: i.operatorId,
    rationale: i.rationale, stage: "identified", stageSince: i.now, blocker: null,
    lastContactAt: null, nextHumanAction: i.nextHumanAction ?? null, consentId: null,
    terms: null, start: null, commitments: [], specimen: Boolean(i.specimen),
    history: [{ at: i.now, detail: `Linked by hand by ${i.operatorId}: ${i.rationale}` }],
  };
}

const move = (c: Connection, now: string, stage: ConnectionStage, detail: string, patch: Partial<Connection> = {}): Connection =>
  ({ ...c, ...patch, stage, stageSince: now, history: [...c.history, { at: now, detail }] });

const FLOW: Record<ConnectionStage, ConnectionStage[]> = {
  identified: ["consent_needed", "closed"], consent_needed: ["consented", "closed"],
  consented: ["submitted", "closed"], submitted: ["in_conversation", "closed"],
  in_conversation: ["offer", "closed"], offer: ["started", "closed"],
  started: [], closed: [],
};

export function advanceConnection(c: Connection, now: string, to: ConnectionStage, detail: string): Connection {
  if (to === "submitted" || to === "started")
    throw new OperatorError("GATED_STAGE", `${to} has its own gate — use submitConnection / recordStart.`);
  if (!FLOW[c.stage].includes(to))
    throw new OperatorError("BAD_STAGE", `${c.stage} cannot go to ${to}.`);
  return move(c, now, to, detail);
}

export function attachConsent(c: Connection, consent: Consent, now: string): Connection {
  if (consent.clinicianId !== c.clinicianId) throw new OperatorError("WRONG_CLINICIAN", "Consent belongs to another clinician.");
  if (consent.recipient.id !== c.need.organizationId) throw new OperatorError("WRONG_RECIPIENT", "Consent names a different organization than this need.");
  return { ...c, consentId: consent.id,
    history: [...c.history, { at: now, detail: `Consent ${consent.id} attached (${consent.purpose}).` }] };
}

/** The consent gate, in code: no active consent for this exact CV, no submission. */
export function submitConnection(c: Connection, consent: Consent | null, now: string, cvContentHash: string): Connection {
  if (c.specimen) throw new OperatorError("SPECIMEN", "Specimen connections never submit.");
  if (c.stage !== "consented") throw new OperatorError("BAD_STAGE", `Stage is ${c.stage}; consent comes before submission.`);
  if (!consent || consent.id !== c.consentId)
    throw new OperatorError("NO_CONSENT", "Missing consent blocks the send. The decision needed is the clinician's.");
  assertConsentCovers(consent, now, { recipientId: c.need.organizationId, cvContentHash });
  return move(c, now, "submitted", `Submitted under consent ${consent.id}, CV ${cvContentHash.slice(0, 12)}.`);
}

export function recordTerms(c: Connection, terms: AgreedTerms, now: string): Connection {
  if (!(terms.feePercentOfBase > 0 && terms.feePercentOfBase < 100))
    throw new OperatorError("BAD_TERMS", "Fee percent must come from real agreed terms.");
  return { ...c, terms, history: [...c.history, { at: now, detail: `Terms agreed (${terms.termsSource}). Clinician fee: none, ever.` }] };
}

export function recordStart(c: Connection, now: string, start: NonNullable<Connection["start"]>): Connection {
  if (c.specimen) throw new OperatorError("SPECIMEN", "Specimen connections never start.");
  if (c.stage !== "offer") throw new OperatorError("BAD_STAGE", `Stage is ${c.stage}; a start follows an offer.`);
  if (!start.evidence.trim() || !start.confirmedBy.trim())
    throw new OperatorError("NO_START_EVIDENCE", "A start needs evidence and a named confirmer. Hope is not a start.");
  if (!(start.baseCompCents > 0)) throw new OperatorError("NO_BASE", "Base compensation must be real and stated.");
  return move(c, now, "started", `Started ${start.startDate}. Evidence: ${start.evidence} (confirmed by ${start.confirmedBy}).`,
    { start, blocker: null });
}

/** Null until a real start with real terms. There is no earlier money object. */
export function feeOnStart(c: Connection): null | {
  clinicianFeeCents: 0; employerFeeCents: number; feePercentOfBase: number;
  startDate: string; guaranteeEndsOn: string; basis: string;
} {
  if (c.stage !== "started" || !c.start || !c.terms) return null;
  return {
    clinicianFeeCents: 0,
    employerFeeCents: Math.round(c.start.baseCompCents * c.terms.feePercentOfBase / 100),
    feePercentOfBase: c.terms.feePercentOfBase,
    startDate: c.start.startDate,
    guaranteeEndsOn: addDays(c.start.startDate, c.terms.guaranteeDays),
    basis: `${c.terms.termsSource}; start evidence: ${c.start.evidence}`,
  };
}

export function connectionStuck(c: Connection, today: string, stageAgeDays = 10):
  { stuck: boolean; stageAgeDays: number; owner: string; reason: string | null } {
  const age = daysBetween(datePart(c.stageSince), datePart(today));
  const open = !["started", "closed"].includes(c.stage);
  return {
    stuck: open && (age >= stageAgeDays || Boolean(c.blocker)),
    stageAgeDays: age, owner: STAGE_OWNERS[c.stage],
    reason: c.blocker ?? (open && age >= stageAgeDays ? `${age} days in ${c.stage}, owner: ${STAGE_OWNERS[c.stage]}.` : null),
  };
}

/** One short brief. It ends when the work ends; specimen rows never enter it. */
export function dailyNodeBrief(i: {
  queue: AdminQueueItem[]; connections: Connection[]; today: string;
}): { needsAHuman: string[]; stalled: string[]; realMoney: string[]; canWait: number } {
  const real = i.connections.filter((c) => !c.specimen);
  const needsAHuman = [
    ...i.queue.filter((q) => !q.specimen && q.nextAction?.owner === "chris")
      .map((q) => `${q.displayName}: ${q.nextAction?.label}`),
    ...real.filter((c) => c.nextHumanAction && !["started", "closed"].includes(c.stage))
      .map((c) => `${c.need.organization} / ${c.need.role}: ${c.nextHumanAction}`),
    ...real.flatMap((c) => c.commitments.filter((x) => x.state === "open" && datePart(x.byWhen) <= datePart(i.today))
      .map((x) => `Commitment due — ${x.who}: ${x.promised} (by ${datePart(x.byWhen)})`)),
  ];
  return {
    needsAHuman,
    stalled: real.filter((c) => connectionStuck(c, i.today).stuck)
      .map((c) => `${c.need.organization} / ${c.need.role}: ${connectionStuck(c, i.today).reason}`),
    realMoney: real.flatMap((c) => { const f = feeOnStart(c);
      return f ? [`${c.need.organization}: employer fee on start, started ${f.startDate}, guarantee to ${f.guaranteeEndsOn}. Clinician paid nothing.`] : []; }),
    canWait: i.queue.filter((q) => !q.specimen && q.state === "claimed" && !q.nextAction).length,
  };
}
