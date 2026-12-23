/**
 * Public-preview contract + pure logic.
 *
 * Laws encoded here, not just in copy:
 * - VitalCV collects evidence and provenance. It is never the verification
 *   layer (NCQA certifies the verifier, not the record), so no
 *   verification state exists in this type system at all.
 * - The only evidence statuses are EVIDENCE_COMPLETE, INCOMPLETE and
 *   DRIFT_DETECTED.
 * - Every fact carries a source name and a checked date (or an explicit
 *   null, which the UI must render as missing — never silently omit).
 * - An NPI is public. It finds public information; it proves nothing.
 * - No fixture or specimen data lives in this file or any production path.
 *
 * This file has no imports on purpose: it is unit-tested directly with
 * node:test (Node >= 22 type stripping) without a build step.
 */

export type EvidenceStatus =
  | "EVIDENCE_COMPLETE"
  | "INCOMPLETE"
  | "DRIFT_DETECTED";

export const STATUS_PLAIN: Record<EvidenceStatus, string> = {
  EVIDENCE_COMPLETE: "Evidence complete",
  INCOMPLETE: "Incomplete",
  DRIFT_DETECTED: "Sources do not match",
};

/** Shape, never colour alone. The words beside the glyph carry the meaning. */
export const STATUS_GLYPH: Record<EvidenceStatus, string> = {
  EVIDENCE_COMPLETE: "●",
  INCOMPLETE: "○",
  DRIFT_DETECTED: "◐",
};

export type FactCategory =
  | "licence"
  | "certification"
  | "education"
  | "practice"
  | "deadline"
  | "other";

/** Strongest facts first (Part A, Home #9); source-system order never wins. */
const CATEGORY_RANK: Record<FactCategory, number> = {
  licence: 0,
  certification: 1,
  education: 2,
  practice: 3,
  deadline: 4,
  other: 5,
};

export interface FactSource {
  /** Human name of the public source, e.g. the registry or board name. */
  name: string;
  /** Official https URL for this source, when one exists. */
  url?: string;
}

export interface ConflictingValue {
  value: string;
  source: FactSource;
  checkedAt: string | null;
}

export interface PublicFact {
  id: string;
  category: FactCategory;
  label: string;
  /** Null means not found / not checked. `gapReason` must then say which. */
  value: string | null;
  status: EvidenceStatus;
  source: FactSource;
  /** ISO timestamp the source was read, or null if it has not been. */
  checkedAt: string | null;
  /** Why a value is absent, in plain words. Required by convention when value is null. */
  gapReason?: string;
  /** What this source does NOT establish. Shown when the line is opened. */
  doesNotEstablish?: string;
  /** For DRIFT_DETECTED: the other public values, each attributed. */
  conflicts?: ConflictingValue[];
}

export type SourceAttemptState = "returned" | "unavailable" | "not_checked";

export interface SourceAttempt {
  sourceName: string;
  state: SourceAttemptState;
  checkedAt: string | null;
  note?: string;
}

export interface PublicPreviewRecord {
  npi: string;
  displayName: string;
  credential?: string;
  specialty?: string;
  /** Public listing location only — never a private address. */
  publicLocation?: string;
  facts: PublicFact[];
  /** Only sources actually attempted or deliberately not checked. */
  sources: SourceAttempt[];
  /** ISO timestamp this preview was assembled. Drives the stale notice. */
  assembledAt: string;
}

/** A name+state search hit. The UI never auto-selects one of these. */
export interface PreviewCandidate {
  npi: string;
  displayName: string;
  credential?: string;
  specialty?: string;
  publicLocation?: string;
  source: FactSource;
  checkedAt: string | null;
}

export type PreviewByNpiResult =
  | { kind: "ok"; record: PublicPreviewRecord }
  | { kind: "not_found"; npi: string; sources: SourceAttempt[] }
  | { kind: "unavailable"; reason: string; sources: SourceAttempt[] }
  | { kind: "error"; message: string };

export type PreviewSearchResult =
  | { kind: "ok"; candidates: PreviewCandidate[]; sources: SourceAttempt[] }
  | { kind: "unavailable"; reason: string; sources: SourceAttempt[] }
  | { kind: "error"; message: string };

export interface NameStateQuery {
  name: string;
  /** Two-letter US state / territory code, upper case. */
  state: string;
  specialty?: string;
}

/**
 * The one seam between this slice and real data. The data lane implements
 * this against real public sources; until then the server wiring returns an
 * honest `unavailable`, never specimen data. Implementations must:
 * - return partial results when one source fails (label it, keep the rest);
 * - attribute every fact; - never upgrade evidence into a verification claim.
 */
export interface PreviewProvider {
  getByNpi(npi: string, signal?: AbortSignal): Promise<PreviewByNpiResult>;
  searchByNameState(
    query: NameStateQuery,
    signal?: AbortSignal,
  ): Promise<PreviewSearchResult>;
}

/* ------------------------------- NPI ---------------------------------- */

export function normalizeNpi(raw: string): string {
  return raw.replace(/[\s-]/g, "");
}

/** NPI check digit: Luhn over the 80840 prefix + the 10 digits. */
export function npiCheckDigitOk(npi: string): boolean {
  const digits = `80840${npi}`;
  let total = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    total += d;
  }
  return total % 10 === 0;
}

export type NpiValidation =
  | { ok: true; npi: string }
  | { ok: false; message: string; entered: string };

/** Errors that repair: name the likely problem, keep what was typed. */
export function validateNpi(raw: string): NpiValidation {
  const entered = raw.trim();
  const npi = normalizeNpi(entered);
  if (npi.length === 0) {
    return { ok: false, entered, message: "Enter your NPI — 10 digits." };
  }
  if (!/^\d+$/.test(npi)) {
    return {
      ok: false,
      entered,
      message: "An NPI is digits only. Remove any letters and try again.",
    };
  }
  if (npi.length !== 10) {
    return {
      ok: false,
      entered,
      message: `That is ${npi.length} digit${npi.length === 1 ? "" : "s"} — an NPI has 10.`,
    };
  }
  if (!npiCheckDigitOk(npi)) {
    return {
      ok: false,
      entered,
      message:
        "Those 10 digits do not pass the NPI check digit, so one is likely mistyped. Compare it with your registry listing.",
    };
  }
  return { ok: true, npi };
}

/* --------------------------- Name + state ------------------------------ */

export const US_STATE_CODES = [
  "AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN",
  "IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH",
  "NJ","NM","NY","NC","ND","OH","OK","OR","PA","PR","RI","SC","SD","TN","TX",
  "UT","VT","VA","WA","WV","WI","WY",
] as const;

export type NameStateValidation =
  | { ok: true; query: NameStateQuery }
  | { ok: false; message: string };

export function validateNameState(
  name: string,
  state: string,
  specialty?: string,
): NameStateValidation {
  const cleanName = name.trim().replace(/\s+/g, " ");
  const cleanState = state.trim().toUpperCase();
  if (cleanName.length < 2) {
    return { ok: false, message: "Enter the name as it appears on your public listing." };
  }
  if (!(US_STATE_CODES as readonly string[]).includes(cleanState)) {
    return { ok: false, message: "Choose the state of your public listing." };
  }
  const cleanSpecialty = specialty?.trim();
  return {
    ok: true,
    query: {
      name: cleanName,
      state: cleanState,
      ...(cleanSpecialty ? { specialty: cleanSpecialty } : {}),
    },
  };
}

/* ------------------------- Route query parsing ------------------------- */

export type PreviewRequest =
  | { kind: "entry" }
  | { kind: "npi"; npi: string }
  | { kind: "search"; query: NameStateQuery }
  | { kind: "invalid"; message: string; enteredNpi?: string };

/**
 * `/preview?npi=…` or `/preview?name=…&state=…`, else the entry screen.
 * The URL carries only public identifiers — a preview link can never claim
 * or edit a record.
 */
export function parsePreviewSearchParams(params: {
  npi?: string;
  name?: string;
  state?: string;
  specialty?: string;
}): PreviewRequest {
  if (params.npi !== undefined && params.npi.trim() !== "") {
    const result = validateNpi(params.npi);
    return result.ok
      ? { kind: "npi", npi: result.npi }
      : { kind: "invalid", message: result.message, enteredNpi: result.entered };
  }
  if ((params.name ?? "").trim() !== "" || (params.state ?? "").trim() !== "") {
    const result = validateNameState(
      params.name ?? "",
      params.state ?? "",
      params.specialty,
    );
    return result.ok
      ? { kind: "search", query: result.query }
      : { kind: "invalid", message: result.message };
  }
  return { kind: "entry" };
}

/* --------------------------- Facts & dates ----------------------------- */

export function sortFacts(facts: PublicFact[]): PublicFact[] {
  return [...facts].sort(
    (a, b) => CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category],
  );
}

export function summarizeFacts(
  facts: PublicFact[],
): Record<EvidenceStatus, number> {
  const counts: Record<EvidenceStatus, number> = {
    EVIDENCE_COMPLETE: 0,
    INCOMPLETE: 0,
    DRIFT_DETECTED: 0,
  };
  for (const fact of facts) counts[fact.status] += 1;
  return counts;
}

const MONTHS = [
  "Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec",
];

/** UTC, locale-independent, and honest about absence. */
export function formatCheckedDate(iso: string | null): string {
  if (!iso) return "date not provided";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "date not provided";
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

export function factAttribution(fact: PublicFact): string {
  return fact.checkedAt
    ? `${fact.source.name} · checked ${formatCheckedDate(fact.checkedAt)}`
    : `${fact.source.name} · not checked yet`;
}

/** Default freshness window for an assembled preview: 24 hours. */
export const PREVIEW_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** True/false when the timestamp is real; null when we cannot honestly say. */
export function isStale(
  assembledAt: string,
  now: Date,
  maxAgeMs: number = PREVIEW_MAX_AGE_MS,
): boolean | null {
  const assembled = new Date(assembledAt).getTime();
  if (Number.isNaN(assembled)) return null;
  return now.getTime() - assembled > maxAgeMs;
}

/** Only https official links are ever rendered as links. */
export function safeHttpsUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Carry the public NPI into claim; never re-ask for it (Part A, Begin #1). */
export function buildClaimHref(claimBaseHref: string, npi: string): string {
  const separator = claimBaseHref.includes("?") ? "&" : "?";
  return `${claimBaseHref}${separator}npi=${encodeURIComponent(npi)}`;
}
