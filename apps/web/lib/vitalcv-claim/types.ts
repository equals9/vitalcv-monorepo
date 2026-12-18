/**
 * VitalCV Lane 4 — Claim / Today / Record domain types.
 *
 * Laws encoded here, not just documented:
 * - An NPI identifies a public record. It never proves the person holding it
 *   is that clinician, so a preview carries no account, edit, share, or
 *   private-data capability.
 * - Record status is exactly one of three evidence states. There is no
 *   "verified" status: VitalCV collects evidence and shows provenance;
 *   NCQA certifies the verifier, not the record.
 * - Private by default; Matches off until the clinician turns it on.
 * - Barebones scope: California PA-C only.
 */

/** The only three record statuses that may ever be shown. */
export type EvidenceStatus = "EVIDENCE_COMPLETE" | "INCOMPLETE" | "DRIFT_DETECTED";

export const EVIDENCE_STATUSES: readonly EvidenceStatus[] = [
  "EVIDENCE_COMPLETE",
  "INCOMPLETE",
  "DRIFT_DETECTED",
] as const;

/** Plain words for the screen. The exact status stays available alongside. */
export const EVIDENCE_STATUS_LABEL: Record<EvidenceStatus, string> = {
  EVIDENCE_COMPLETE: "Evidence complete",
  INCOMPLETE: "Incomplete",
  DRIFT_DETECTED: "Drift detected",
};

export type IsoDateTime = string; // ISO 8601, e.g. 2026-12-16T17:00:00.000Z
export type IsoDate = string; // YYYY-MM-DD

/** Where a fact came from. Provenance is mandatory, never optional chrome. */
export interface SourceRef {
  /** Human name, e.g. "NPPES", "California Physician Assistant Board". */
  name: string;
  /** Canonical source URL when one exists; omit rather than invent. */
  url?: string;
  /** When VitalCV collected it. */
  collectedAt: IsoDateTime;
  /** The source's own last-updated date, when the source states one. */
  sourceUpdatedAt?: IsoDate;
}

export type FactGroup =
  | "identity"
  | "licence"
  | "certification"
  | "education"
  | "practice"
  | "other";

export interface RecordFact {
  id: string;
  group: FactGroup;
  label: string;
  value: string;
  source: SourceRef;
  /** True only when two collected sources disagree, or a source changed
   *  against the clinician-confirmed value. Never a quality judgement. */
  drift?: { detail: string; detectedAt: IsoDateTime };
  /** Expiry/renewal date when the source states one (drives clocks). */
  expiresOn?: IsoDate;
}

/** Something we know is missing. `onlyClinicianCanClose` marks the Macie
 *  lesson: the one gap no public source can fill. */
export interface RecordGap {
  id: string;
  group: FactGroup;
  label: string;
  whyItMatters: string;
  onlyClinicianCanClose: boolean;
  /** Minutes of clinician effort, honest and small. */
  effortMinutes: number;
  dueOn?: IsoDate;
  /** Source that revealed the gap (e.g. NPPES has no licence number). */
  source: SourceRef;
}

/** A source we have not collected from yet. Shown as "not checked" —
 *  absence of evidence is never dressed up as a clean result. */
export interface NotChecked {
  id: string;
  label: string;
  reason: string;
}

export interface ClinicianRecord {
  npi: string;
  /** Barebones scope guard. Other credentials/states are out of this lane. */
  credential: "PA-C";
  state: "CA";
  displayName: string;
  facts: RecordFact[];
  gaps: RecordGap[];
  notChecked: NotChecked[];
}

/** Public preview: collected public facts only. No private fields exist on
 *  this type, so a preview cannot leak them by accident. */
export interface PublicPreview {
  kind: "preview";
  npi: string;
  displayName: string;
  credential: "PA-C";
  state: "CA";
  facts: RecordFact[];
  alreadyClaimed: boolean;
}

export interface ConsentSummary {
  /** Always true at claim; sharing is opt-in per recipient, later. */
  privateByDefault: true;
  matchesOn: boolean;
  /** Recipients the clinician has explicitly shared with. Empty at claim. */
  sharedWith: string[];
  consentVersion: string;
  acceptedAt: IsoDateTime;
}

export interface RecordChange {
  id: string;
  at: IsoDateTime;
  summary: string;
  source: SourceRef;
  kind: "source_update" | "drift" | "clinician_edit" | "claim_attempt" | "consent";
}

/** Where the clinician left off, so return never means starting over. */
export interface ResumeState {
  clinicianId: string;
  door: Door;
  /** Plain label, e.g. "Adding your CA licence number". */
  label: string;
  href: string;
  /** Opaque, non-sensitive step id only — never licence numbers or codes. */
  step?: string;
  updatedAt: IsoDateTime;
}

export type Door = "today" | "record" | "cv" | "matches";

export interface NextAction {
  id: string;
  title: string;
  why: string;
  dueOn: IsoDate | null;
  effortMinutes: number;
  source: SourceRef;
  href: string;
  /** Lower sorts first. See task-engine.ts for the fixed priority bands. */
  priority: number;
  snooze: { snoozedUntil: IsoDateTime | null; canSnooze: boolean };
}

export interface Clock {
  id: string;
  label: string;
  expiresOn: IsoDate;
  daysRemaining: number;
  source: SourceRef;
}

/** NPI: 10 digits, Luhn check over the 80840 prefix + first 9 digits.
 *  Passing this means "well-formed identifier" and nothing more. */
export function isWellFormedNpi(npi: string): boolean {
  if (!/^\d{10}$/.test(npi)) return false;
  const digits = ("80840" + npi.slice(0, 9)).split("").map(Number);
  let sum = 0;
  // Double every second digit from the right of the 14-digit body.
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits[i]!;
    if ((digits.length - 1 - i) % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(npi[9]);
}
