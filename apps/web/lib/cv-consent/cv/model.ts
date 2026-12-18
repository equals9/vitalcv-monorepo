/**
 * The clinician CV: a two-layer ledger, built from the record plus the
 * clinician's own words.
 *
 * Laws encoded here, not left to copy:
 * - Immutable past (degree / training / publications, receipted once) and
 *   volatile present (license / sanctions / privileges, freshly collected
 *   dated entries) are different layers and never blur.
 * - Every line carries issuer, source, date, and expiry. An expiry the
 *   source did not state is `null` + `expiryStated: false` — never omitted,
 *   never invented.
 * - Source-collected facts and clinician-entered words are typed apart.
 *   Facts cannot be typed over here; correcting one is a record fix flow.
 * - Provenance, never verification. This is a collection layer. The only
 *   evidence states are EVIDENCE_COMPLETE / INCOMPLETE / DRIFT_DETECTED.
 * - Gaps are named in the document model, never silently dropped, and a
 *   career gap is never scored or flagged as a defect.
 * - Private by default: no contact field is included unless named.
 * - Dated and versioned, content-hashed. Rebuilding identical content
 *   returns the previous version instead of minting a fake new one.
 */
import { contentHashOf } from "../shared/canonical";
import { datePart, daysBetween } from "../shared/dates";

export const CV_SECTIONS = [
  "summary", "education", "training", "work", "licenses",
  "certifications", "privileges", "sanctions", "publications", "identifiers",
] as const;
export type CvSectionId = (typeof CV_SECTIONS)[number];

export const CV_SECTION_LABELS: Record<CvSectionId, string> = {
  summary: "Summary", education: "Education", training: "Training",
  work: "Work", licenses: "Licenses", certifications: "Certifications",
  privileges: "Privileges", sanctions: "Sanctions and exclusions",
  publications: "Publications", identifiers: "Identifiers",
};

export type EvidenceStatus = "EVIDENCE_COMPLETE" | "INCOMPLETE" | "DRIFT_DETECTED";
export type LedgerLayer = "immutable_past" | "volatile_present";
export type Authorship = "source_collected" | "clinician_entered";

export const PROVENANCE_STATEMENT =
  "Collected from the sources named on each line, on the dates shown. " +
  "VitalCV is a collection and provenance layer, not a verification layer: " +
  "the receiving organization remains responsible for its own primary-source " +
  "verification, credentialing, and privileging. Lines marked clinician-entered " +
  "are the clinician's own words, not source-collected facts.";

/** One source-collected fact from the record (NPPES, state board, OIG, ...). */
export interface RecordLine {
  id: string;
  section: CvSectionId;
  layer: LedgerLayer;
  title: string;
  detail?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  evidenceStatus: EvidenceStatus;
  /** Who issued the underlying credential/fact; null = source did not state it. */
  issuer: string | null;
  source: string;
  sourceUrl?: string | null;
  collectedAt: string;
  expiryDate: string | null;
}

/** Education / work / narrative the clinician typed themselves. */
export interface ClinicianEntry {
  id: string;
  kind: "education" | "training" | "work" | "summary" | "publication" | "gap_explanation";
  title: string;
  organization?: string | null;
  detail?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  enteredAt: string;
  updatedAt?: string | null;
}

export interface LineProvenance {
  issuer: string | null;
  source: string;
  sourceUrl: string | null;
  /** Collection date for source lines; entry date for clinician words. */
  date: string;
  expiryDate: string | null;
  expiryStated: boolean;
}

export interface CvLine {
  id: string;
  section: CvSectionId;
  layer: LedgerLayer | "clinician_words";
  authorship: Authorship;
  title: string;
  detail: string | null;
  startDate: string | null;
  endDate: string | null;
  /** Null for clinician words — we do not grade the clinician's own sentences. */
  evidenceStatus: EvidenceStatus | null;
  /** Judged against the generation date only; never a claim about today at the source. */
  expiryState: "expired_as_collected" | "not_expired_as_collected" | "no_expiry_stated";
  provenance: LineProvenance;
}

export interface CvGap {
  id: string;
  kind: "missing_section" | "timeline" | "incomplete_line" | "drifted_line" | "expired_line";
  section: CvSectionId;
  label: string;
  /** The one action that closes it, in plain words. */
  action: string;
  from: string | null;
  to: string | null;
  clinicianExplanation: string | null;
}

export interface CvIdentity {
  clinicianId: string;
  displayName: string;
  credential?: string | null;
  npi?: string | null;
  specialty?: string | null;
}

export type ContactField = "email" | "phone" | "city" | "state";
export type CvContact = Partial<Record<ContactField, string>>;

export interface CvSection { id: CvSectionId; label: string; lines: CvLine[] }

export interface CvDocument {
  schemaVersion: 1;
  clinicianId: string;
  version: number;
  supersedesVersion: number | null;
  generatedAt: string;
  /** Hash of exactly this view's content — what consent pins and preview shows. */
  contentHash: string;
  /** Set when this is a field-selected view of a fuller version. */
  derivedFromContentHash: string | null;
  identity: CvIdentity;
  contact: CvContact;
  sections: CvSection[];
  gaps: CvGap[];
  provenanceStatement: string;
}

export interface BuildCvInput {
  identity: CvIdentity;
  contact?: CvContact;
  recordLines: RecordLine[];
  clinicianEntries: ClinicianEntry[];
}

export interface BuildCvOptions {
  now: string;
  previous?: CvDocument | null;
  includeSections?: CvSectionId[];
  /** Default: none. Private by default is a type-level habit here. */
  includeContactFields?: ContactField[];
  expectedSections?: CvSectionId[];
  /** Timeline silence worth naming (not scoring). Default 180 days. */
  timelineGapDays?: number;
}

const ENTRY_SECTION: Record<Exclude<ClinicianEntry["kind"], "gap_explanation">, CvSectionId> = {
  education: "education", training: "training", work: "work",
  summary: "summary", publication: "publications",
};

function expiryState(expiry: string | null, onDate: string): CvLine["expiryState"] {
  if (!expiry) return "no_expiry_stated";
  return daysBetween(onDate, expiry) < 0 ? "expired_as_collected" : "not_expired_as_collected";
}

function fromRecord(line: RecordLine, onDate: string): CvLine {
  return {
    id: line.id, section: line.section, layer: line.layer,
    authorship: "source_collected", title: line.title,
    detail: line.detail ?? null, startDate: line.startDate ?? null,
    endDate: line.endDate ?? null, evidenceStatus: line.evidenceStatus,
    expiryState: expiryState(line.expiryDate, onDate),
    provenance: {
      issuer: line.issuer, source: line.source, sourceUrl: line.sourceUrl ?? null,
      date: line.collectedAt, expiryDate: line.expiryDate,
      expiryStated: line.expiryDate !== null,
    },
  };
}

function fromEntry(entry: ClinicianEntry): CvLine {
  const section = ENTRY_SECTION[entry.kind as keyof typeof ENTRY_SECTION];
  return {
    id: entry.id, section, layer: "clinician_words", authorship: "clinician_entered",
    title: entry.organization ? `${entry.title} — ${entry.organization}` : entry.title,
    detail: entry.detail ?? null, startDate: entry.startDate ?? null,
    endDate: entry.endDate ?? null, evidenceStatus: null,
    expiryState: "no_expiry_stated",
    provenance: {
      issuer: entry.organization ?? null, source: "Clinician-entered",
      sourceUrl: null, date: entry.updatedAt ?? entry.enteredAt,
      expiryDate: null, expiryStated: false,
    },
  };
}

function findGaps(
  lines: CvLine[], entries: ClinicianEntry[],
  expected: CvSectionId[], included: CvSectionId[], gapDays: number,
): CvGap[] {
  const gaps: CvGap[] = [];
  for (const section of expected) {
    if (!included.includes(section)) continue;
    if (!lines.some((l) => l.section === section)) {
      gaps.push({
        id: `gap:missing:${section}`, kind: "missing_section", section,
        label: `No ${CV_SECTION_LABELS[section].toLowerCase()} on record yet.`,
        action: section === "education" || section === "work"
          ? `Add your ${CV_SECTION_LABELS[section].toLowerCase()} in your own words.`
          : "Check the record — VitalCV has not collected this, or the source returned nothing.",
        from: null, to: null, clinicianExplanation: null,
      });
    }
  }
  for (const l of lines) {
    if (l.evidenceStatus === "INCOMPLETE") gaps.push({
      id: `gap:incomplete:${l.id}`, kind: "incomplete_line", section: l.section,
      label: `${l.title} is incomplete as collected from ${l.provenance.source}.`,
      action: "Open the record fix flow for this line.",
      from: null, to: null, clinicianExplanation: null,
    });
    if (l.evidenceStatus === "DRIFT_DETECTED") gaps.push({
      id: `gap:drift:${l.id}`, kind: "drifted_line", section: l.section,
      label: `${l.title} drifted: sources disagree as of ${datePart(l.provenance.date)}.`,
      action: "Review both values in the record and correct at the source that is wrong.",
      from: null, to: null, clinicianExplanation: null,
    });
    if (l.expiryState === "expired_as_collected") gaps.push({
      id: `gap:expired:${l.id}`, kind: "expired_line", section: l.section,
      label: `${l.title} shows an expiry of ${l.provenance.expiryDate}, already past when this CV was generated.`,
      action: `Renew with ${l.provenance.issuer ?? l.provenance.source}, or re-collect if you already have.`,
      from: null, to: l.provenance.expiryDate, clinicianExplanation: null,
    });
  }
  // Timeline silence between dated education/training/work intervals.
  const intervals = lines
    .filter((l) => ["education", "training", "work"].includes(l.section) && l.startDate)
    .map((l) => ({ start: datePart(l.startDate as string), end: l.endDate ? datePart(l.endDate) : null }))
    .sort((a, b) => a.start.localeCompare(b.start));
  let coveredTo: string | null = null;
  for (const iv of intervals) {
    if (coveredTo && daysBetween(coveredTo, iv.start) > gapDays) {
      const explanation = entries.find((e) =>
        e.kind === "gap_explanation" && e.startDate && e.endDate &&
        datePart(e.startDate) <= iv.start && datePart(e.endDate) >= (coveredTo as string));
      gaps.push({
        id: `gap:timeline:${coveredTo}:${iv.start}`, kind: "timeline", section: "work",
        label: `Nothing dated between ${coveredTo} and ${iv.start}.`,
        action: "Optional: add one line in your own words. Never required, never scored.",
        from: coveredTo, to: iv.start,
        clinicianExplanation: explanation ? (explanation.detail ?? explanation.title) : null,
      });
    }
    if (iv.end && (!coveredTo || iv.end > coveredTo)) coveredTo = iv.end;
    if (!iv.end) coveredTo = null; // open-ended (current) interval: no silence after it
  }
  return gaps;
}

function hashContent(doc: Omit<CvDocument, "contentHash" | "version" | "supersedesVersion" | "generatedAt">): string {
  return contentHashOf(doc);
}

export function buildCv(input: BuildCvInput, opts: BuildCvOptions): CvDocument {
  const onDate = datePart(opts.now);
  const included = opts.includeSections ?? [...CV_SECTIONS];
  const lines = [
    ...input.recordLines.map((l) => fromRecord(l, onDate)),
    ...input.clinicianEntries.filter((e) => e.kind !== "gap_explanation").map(fromEntry),
  ].filter((l) => included.includes(l.section));

  const contact: CvContact = {};
  for (const f of opts.includeContactFields ?? []) {
    if (input.contact?.[f]) contact[f] = input.contact[f];
  }
  const sections: CvSection[] = CV_SECTIONS
    .filter((id) => included.includes(id))
    .map((id) => ({
      id, label: CV_SECTION_LABELS[id],
      lines: lines.filter((l) => l.section === id)
        .sort((a, b) => (b.startDate ?? "").localeCompare(a.startDate ?? "") || a.title.localeCompare(b.title)),
    }))
    .filter((s) => s.lines.length > 0);

  const body = {
    schemaVersion: 1 as const, clinicianId: input.identity.clinicianId,
    derivedFromContentHash: null, identity: input.identity, contact, sections,
    gaps: findGaps(lines, input.clinicianEntries,
      opts.expectedSections ?? ["education", "work", "licenses"],
      included, opts.timelineGapDays ?? 180),
    provenanceStatement: PROVENANCE_STATEMENT,
  };
  const hash = hashContent(body);
  const prev = opts.previous ?? null;
  if (prev && prev.contentHash === hash && prev.clinicianId === body.clinicianId) return prev;
  return {
    ...body, version: prev ? prev.version + 1 : 1,
    supersedesVersion: prev ? prev.version : null,
    generatedAt: opts.now, contentHash: hash,
  };
}

export interface CvFieldSelection { sections: CvSectionId[]; contactFields: ContactField[] }

/**
 * The exact view a named receiver would get. Consent pins THIS hash, so
 * "preview exactly what they receive" and "what was sent" cannot diverge.
 * Gaps outside the selected sections drop out; gaps inside stay named.
 */
export function selectCvView(doc: CvDocument, sel: CvFieldSelection): CvDocument {
  const contact: CvContact = {};
  for (const f of sel.contactFields) if (doc.contact[f]) contact[f] = doc.contact[f];
  const body = {
    schemaVersion: 1 as const, clinicianId: doc.clinicianId,
    derivedFromContentHash: doc.derivedFromContentHash ?? doc.contentHash,
    identity: doc.identity, contact,
    sections: doc.sections.filter((s) => sel.sections.includes(s.id)),
    gaps: doc.gaps.filter((g) => sel.sections.includes(g.section)),
    provenanceStatement: doc.provenanceStatement,
  };
  return {
    ...body, version: doc.version, supersedesVersion: doc.supersedesVersion,
    generatedAt: doc.generatedAt, contentHash: hashContent(body),
  };
}

/** What changed between two versions, by line id — "2 lines updated" with receipts. */
export function diffCv(a: CvDocument, b: CvDocument): { added: string[]; removed: string[]; changed: string[] } {
  const flat = (d: CvDocument) => new Map(d.sections.flatMap((s) => s.lines).map((l) => [l.id, contentHashOf(l)]));
  const ma = flat(a), mb = flat(b);
  return {
    added: [...mb.keys()].filter((id) => !ma.has(id)),
    removed: [...ma.keys()].filter((id) => !mb.has(id)),
    changed: [...mb.keys()].filter((id) => ma.has(id) && ma.get(id) !== mb.get(id)),
  };
}
