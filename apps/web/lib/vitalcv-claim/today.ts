/**
 * Today + Record view models. Pure builders; components only render.
 * Today order is law: where you stand (one line) → the one next action →
 * where you left off → what changed → consent → clocks. The action is
 * always above changes, in the model and in the component.
 */
import { daysUntil, deriveEvidenceStatus, pickNextAction } from "./task-engine.ts";
import type { Snoozes } from "./task-engine.ts";
import { EVIDENCE_STATUS_LABEL } from "./types.ts";
import type {
  Clock, ClinicianRecord, ConsentSummary, EvidenceStatus, FactGroup,
  NextAction, RecordChange, RecordFact, ResumeState,
} from "./types.ts";

export interface TodayModel {
  standOneLine: string;
  status: EvidenceStatus;
  nextAction: NextAction | null;
  nextWakeAt: string | null;
  remaining: number;
  leftOff: ResumeState | null;
  changes: RecordChange[];
  consent: { summary: string; matchesOn: boolean; sharedWith: string[] };
  clocks: Clock[];
}

export function buildClocks(r: ClinicianRecord, now: Date): Clock[] {
  return r.facts
    .filter((f) => f.expiresOn)
    .map((f) => ({ id: f.id, label: f.label, expiresOn: f.expiresOn!,
      daysRemaining: daysUntil(f.expiresOn!, now), source: f.source }))
    .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.id.localeCompare(b.id));
}

/** One honest line. Real counts, no percentage without a denominator,
 *  no "verified", no selling copy. */
export function standOneLine(r: ClinicianRecord, status: EvidenceStatus): string {
  const drift = r.facts.filter((f) => f.drift).length;
  const bits = [`${r.facts.length} fact${r.facts.length === 1 ? "" : "s"} collected`];
  if (r.gaps.length) bits.push(`${r.gaps.length} gap${r.gaps.length === 1 ? "" : "s"}`);
  if (drift) bits.push(`${drift} disagreement${drift === 1 ? "" : "s"} between sources`);
  if (r.notChecked.length) bits.push(`${r.notChecked.length} source${r.notChecked.length === 1 ? "" : "s"} not checked yet`);
  return `${EVIDENCE_STATUS_LABEL[status]} — ${bits.join(", ")}. Private.`;
}

export function consentLine(c: ConsentSummary): string {
  const shared = c.sharedWith.length
    ? `Shared only with ${c.sharedWith.join(", ")}.`
    : "Shared with no one.";
  return `Private by default. ${shared} Matches ${c.matchesOn ? "on" : "off"}.`;
}

export function buildToday(input: {
  record: ClinicianRecord; consent: ConsentSummary; changes: RecordChange[];
  leftOff: ResumeState | null; snoozes?: Snoozes; now: Date; changeLimit?: number;
}): TodayModel {
  const status = deriveEvidenceStatus(input.record);
  const next = pickNextAction(input.record, input.now, input.snoozes ?? {});
  return {
    standOneLine: standOneLine(input.record, status),
    status,
    nextAction: next.action,
    nextWakeAt: next.nextWakeAt,
    remaining: next.remaining,
    leftOff: input.leftOff,
    changes: [...input.changes]
      .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
      .slice(0, input.changeLimit ?? 10),
    consent: { summary: consentLine(input.consent), matchesOn: input.consent.matchesOn,
      sharedWith: input.consent.sharedWith },
    clocks: buildClocks(input.record, input.now),
  };
}

/* ------------------------------- Record -------------------------------- */

const GROUP_ORDER: FactGroup[] = ["identity", "licence", "certification", "education", "practice", "other"];
export const GROUP_LABEL: Record<FactGroup, string> = {
  identity: "Identity", licence: "California licence", certification: "Certification",
  education: "Education", practice: "Practice", other: "Other",
};

export interface RecordSection {
  group: FactGroup; label: string; facts: RecordFact[];
  gaps: ClinicianRecord["gaps"];
}

export interface RecordModel {
  displayName: string; npi: string; status: EvidenceStatus; standOneLine: string;
  sections: RecordSection[]; notChecked: ClinicianRecord["notChecked"];
  /** Shown verbatim; collection is never dressed as verification. */
  provenanceNote: string;
}

export const PROVENANCE_NOTE =
  "VitalCV collects evidence and shows where every fact came from. It is not the verification layer: a hospital or employer still runs its own primary-source checks (NCQA certifies the verifier, not the record).";

export function buildRecord(r: ClinicianRecord): RecordModel {
  const status = deriveEvidenceStatus(r);
  return {
    displayName: r.displayName, npi: r.npi, status,
    standOneLine: standOneLine(r, status),
    sections: GROUP_ORDER
      .map((group) => ({ group, label: GROUP_LABEL[group],
        facts: r.facts.filter((f) => f.group === group),
        gaps: r.gaps.filter((g) => g.group === group) }))
      .filter((s) => s.facts.length || s.gaps.length),
    notChecked: r.notChecked,
    provenanceNote: PROVENANCE_NOTE,
  };
}
