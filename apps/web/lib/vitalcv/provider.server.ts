import {
  NPPES_LIMITATIONS,
  NPPES_SOURCE,
  NppesClient,
  normalizeNppesResult,
  parsePersonName,
} from "@vitalcv/proof-engine";
import type {
  NameStateQuery,
  PreviewByNpiResult,
  PreviewCandidate,
  PreviewProvider,
  PreviewSearchResult,
  PublicFact,
  PublicPreviewRecord,
  SourceAttempt,
} from "./preview";

/**
 * THE wiring point — the only file the data lane needs to touch.
 *
 * Wired 2026-12-17 (Lane A, staging): the real provider is the Proof
 * Engine's NPPES client (@vitalcv/proof-engine, PR #1517 — this PR stacks
 * on #1517 and does not vendor that package). NPPES is a public registry:
 * it finds public information and proves nothing. Every fact below is
 * attributed to NPPES with the time it was read, and every record carries
 * the NPPES limitations in plain language. There is no specimen, cached
 * demo, or invented clinician data in this path: when NPPES cannot be
 * read, the result is an honest `unavailable`, never a plausible record.
 *
 * Server-side only; no keys are needed for the public NPPES API and none
 * are read here.
 */

const NPPES_FACT_SOURCE = {
  name: NPPES_SOURCE.sourceName as string,
  url: "https://npiregistry.cms.hhs.gov/",
};

/** Plain-language boundary, sourced from the Proof Engine's NPPES limitations. */
const DOES_NOT_ESTABLISH = NPPES_LIMITATIONS.join(" ");

interface NppesFields {
  npi?: string;
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  credentialVerbatim?: string | null;
  enumerationDate?: string | null;
  lastUpdatedInNppes?: string | null;
  nppesStatusVerbatim?: string | null;
  taxonomies?: Array<{
    code?: string;
    desc?: string;
    primary?: boolean;
    state?: string;
    license?: string;
  }>;
  primaryPractice?: {
    city?: string;
    state?: string;
    postal_code?: string;
  };
}

function asFields(fields: unknown): NppesFields {
  return (fields ?? {}) as NppesFields;
}

function displayNameOf(fields: NppesFields): string | null {
  const parts = [fields.firstName, fields.middleName, fields.lastName]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : null;
}

function primaryTaxonomy(fields: NppesFields) {
  const taxonomies = Array.isArray(fields.taxonomies) ? fields.taxonomies : [];
  return taxonomies.find((t) => t.primary) ?? taxonomies[0];
}

function publicLocationOf(fields: NppesFields): string | undefined {
  const city = fields.primaryPractice?.city?.trim();
  const state = fields.primaryPractice?.state?.trim();
  if (city && state) return `${city}, ${state}`;
  return city ?? state ?? undefined;
}

function fact(
  partial: Omit<PublicFact, "source" | "doesNotEstablish">,
): PublicFact {
  return { ...partial, source: NPPES_FACT_SOURCE, doesNotEstablish: DOES_NOT_ESTABLISH };
}

function presentOrGap(
  base: Pick<PublicFact, "id" | "category" | "label">,
  value: string | null | undefined,
  checkedAt: string,
  gapLabel: string,
): PublicFact {
  const clean = typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  if (clean) {
    return fact({ ...base, value: clean, status: "EVIDENCE_COMPLETE", checkedAt });
  }
  return fact({
    ...base,
    value: null,
    status: "INCOMPLETE",
    checkedAt,
    gapReason: `NPPES did not list ${gapLabel} for this record when it was read.`,
  });
}

function recordToPreview(
  npi: string,
  fields: NppesFields,
  collectedAt: string,
  assembledAt: string,
): PublicPreviewRecord {
  const displayName = displayNameOf(fields);
  const taxonomy = primaryTaxonomy(fields);
  const specialty = taxonomy?.desc?.trim() || undefined;
  const publicLocation = publicLocationOf(fields);
  const locationValue =
    publicLocation ??
    (fields.primaryPractice?.postal_code
      ? `ZIP ${fields.primaryPractice.postal_code}`
      : null);

  const facts: PublicFact[] = [
    presentOrGap(
      { id: "nppes-name", category: "other", label: "Name in the NPPES listing" },
      displayName,
      collectedAt,
      "a name",
    ),
    presentOrGap(
      { id: "nppes-credential", category: "other", label: "Credential as listed in NPPES" },
      fields.credentialVerbatim,
      collectedAt,
      "a credential",
    ),
    presentOrGap(
      { id: "nppes-specialty", category: "practice", label: "Primary specialty (NPPES taxonomy)" },
      specialty ?? null,
      collectedAt,
      "a primary taxonomy",
    ),
    presentOrGap(
      { id: "nppes-location", category: "practice", label: "Practice location in NPPES (city and state only)" },
      locationValue,
      collectedAt,
      "a practice city or state",
    ),
    presentOrGap(
      { id: "nppes-enumeration-date", category: "other", label: "NPI enumeration date in NPPES" },
      fields.enumerationDate,
      collectedAt,
      "an enumeration date",
    ),
    presentOrGap(
      { id: "nppes-last-updated", category: "other", label: "Last updated in NPPES" },
      fields.lastUpdatedInNppes,
      collectedAt,
      "a last-updated date",
    ),
    presentOrGap(
      { id: "nppes-status", category: "other", label: "NPPES status, as listed (verbatim)" },
      fields.nppesStatusVerbatim,
      collectedAt,
      "a status",
    ),
  ];

  return {
    npi,
    displayName: displayName ?? "Name not listed in NPPES",
    ...(fields.credentialVerbatim?.trim()
      ? { credential: fields.credentialVerbatim.trim() }
      : {}),
    ...(specialty ? { specialty } : {}),
    ...(publicLocation ? { publicLocation } : {}),
    facts,
    sources: [
      {
        sourceName: NPPES_SOURCE.sourceName as string,
        state: "returned",
        checkedAt: collectedAt,
      },
    ],
    assembledAt,
  };
}

function unavailableResult(reason: string, note?: string): {
  kind: "unavailable";
  reason: string;
  sources: SourceAttempt[];
} {
  return {
    kind: "unavailable",
    reason,
    sources: [
      {
        sourceName: NPPES_SOURCE.sourceName as string,
        state: "unavailable",
        checkedAt: null,
        ...(note ? { note } : {}),
      },
    ],
  };
}

const UNAVAILABLE_REASON =
  "The NPPES registry could not be read right now, so VitalCV cannot show a record honestly. Nothing was invented to fill the gap — try again later.";

export interface NppesPreviewProviderOptions {
  /** Injectable for tests; defaults to a real client over global fetch. */
  client?: Pick<NppesClient, "lookupByNpi">;
  /** Injectable for tests; used only by name+state search. */
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  now?: () => Date;
}

export class NppesPreviewProvider implements PreviewProvider {
  private readonly client: Pick<NppesClient, "lookupByNpi">;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly now: () => Date;

  constructor(options: NppesPreviewProviderOptions = {}) {
    this.client = options.client ?? new NppesClient();
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.baseUrl = options.baseUrl ?? (NPPES_SOURCE.baseUrl as string);
    this.now = options.now ?? (() => new Date());
  }

  async getByNpi(npi: string, _signal?: AbortSignal): Promise<PreviewByNpiResult> {
    let record;
    try {
      record = await this.client.lookupByNpi(npi);
    } catch (error) {
      // Includes ProofEngineError NPPES_RATE_LIMITED (429): the client
      // hard-stops on 429 and this layer never retry-loops around it.
      const code =
        error instanceof Error && "code" in error
          ? String((error as { code: unknown }).code)
          : "NPPES_ERROR";
      return unavailableResult(UNAVAILABLE_REASON, `NPPES read failed (${code}).`);
    }

    const collectedAt = record.collectedAt;
    if (record.outcome === "NOT_FOUND") {
      return {
        kind: "not_found",
        npi,
        sources: [
          {
            sourceName: NPPES_SOURCE.sourceName as string,
            state: "returned",
            checkedAt: collectedAt,
            note: "NPPES returned no listing for this NPI.",
          },
        ],
      };
    }
    if (record.outcome !== "FOUND") {
      return unavailableResult(
        UNAVAILABLE_REASON,
        `NPPES outcome was ${record.outcome}.`,
      );
    }
    return {
      kind: "ok",
      record: recordToPreview(
        npi,
        asFields(record.fields),
        collectedAt,
        this.now().toISOString(),
      ),
    };
  }

  async searchByNameState(
    query: NameStateQuery,
    signal?: AbortSignal,
  ): Promise<PreviewSearchResult> {
    // NppesClient has no name search, so this calls the same public
    // NPPES API v2.1 directly and normalizes with the Proof Engine's
    // own normalizer, keeping one mapping for both paths.
    const { firstName, lastName } = parsePersonName(query.name);
    const params = new URLSearchParams({
      version: "2.1",
      first_name: firstName,
      last_name: lastName,
      state: query.state,
      limit: "50",
    });
    if (query.specialty) params.set("taxonomy_description", query.specialty);
    const url = `${this.baseUrl}?${params.toString()}`;

    let body: { results?: unknown[] };
    try {
      const response = await this.fetchImpl(url, {
        headers: { accept: "application/json" },
        signal: signal ?? AbortSignal.timeout(10_000),
      });
      if (response.status === 429) {
        // Hard stop, never auto-retried — same law as the Proof Engine client.
        return unavailableResult(
          UNAVAILABLE_REASON,
          "NPPES returned 429 (rate limited); not retried.",
        );
      }
      if (!response.ok) {
        return unavailableResult(
          UNAVAILABLE_REASON,
          `NPPES returned HTTP ${response.status}.`,
        );
      }
      body = (await response.json()) as { results?: unknown[] };
      if (
        body &&
        "Errors" in body &&
        Array.isArray((body as { Errors?: unknown[] }).Errors) &&
        ((body as { Errors?: unknown[] }).Errors?.length ?? 0) > 0
      ) {
        return unavailableResult(UNAVAILABLE_REASON, "NPPES returned an API error.");
      }
    } catch {
      return unavailableResult(UNAVAILABLE_REASON, "NPPES search request failed.");
    }

    const checkedAt = this.now().toISOString();
    const results = Array.isArray(body?.results) ? body.results : [];
    const candidates: PreviewCandidate[] = results.map((raw) => {
      const fields = asFields(normalizeNppesResult(raw));
      const taxonomy = primaryTaxonomy(fields);
      const publicLocation = publicLocationOf(fields);
      return {
        npi: String(fields.npi ?? ""),
        displayName: displayNameOf(fields) ?? "Name not listed in NPPES",
        ...(fields.credentialVerbatim?.trim()
          ? { credential: fields.credentialVerbatim.trim() }
          : {}),
        ...(taxonomy?.desc?.trim() ? { specialty: taxonomy.desc.trim() } : {}),
        ...(publicLocation ? { publicLocation } : {}),
        source: NPPES_FACT_SOURCE,
        checkedAt,
      };
    });

    // Candidates are returned as-is; the UI never auto-selects one.
    return {
      kind: "ok",
      candidates,
      sources: [
        {
          sourceName: NPPES_SOURCE.sourceName as string,
          state: "returned",
          checkedAt,
        },
      ],
    };
  }
}

let sharedProvider: NppesPreviewProvider | null = null;

export function getPreviewProvider(): PreviewProvider {
  // One shared provider so the only caching in this path is the
  // NppesClient's own cache; previews are re-assembled per request.
  sharedProvider ??= new NppesPreviewProvider();
  return sharedProvider;
}

/**
 * Claim route, once the auth/claim lane names it (e.g. "/claim").
 * Null renders the honest "claiming is not open here yet" ending instead
 * of a button that goes nowhere.
 */
export const CLAIM_BASE_HREF: string | null = null;

/** Signed-in returning door (Today), once auth names it. Null hides it. */
export const RETURNING_HREF: string | null = null;
