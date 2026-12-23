// Shared contract for the VitalCV Proof Engine. Collection/provenance only —
// there is deliberately no "verified" type in this file.
export type SourceId = 'NPPES' | 'CA_DCA_PA' | 'OIG_LEIE';
export type GateStatus = 'EVIDENCE_COMPLETE' | 'INCOMPLETE' | 'DRIFT_DETECTED';
export type Outcome =
  | 'FOUND' | 'NOT_FOUND' | 'UNAVAILABLE' | 'MANUAL_CAPTURE_REQUIRED'
  | 'NO_MATCH_IN_FILE' | 'MATCH_BY_NPI' | 'POSSIBLE_NAME_MATCH';

export interface EvidenceRecord<F = Record<string, unknown>> {
  schemaVersion: string;
  sourceId: SourceId;
  sourceName: string;
  sourceOwner: string;
  cadence: string;
  collectedAt: string; // ISO; original collection time even on cache hit
  coverage: { through?: string; fileLabel?: string | null; currentAsOfOnSite?: string; note?: string } | null;
  outcome: Outcome;
  collectionOwner: string;
  nextActionOwner: string;
  fields: F;
  provenance: { mode: string; synthetic?: boolean; [k: string]: unknown };
  limitations: string[];
}

export interface GateResult {
  status: GateStatus;
  evaluatedAt: string;
  incompleteReasons: Array<{ sourceId: string; code: string; detail: string; nextActionOwner: string }>;
  drift: Array<Record<string, unknown>>;
  reviewFlags: Array<{ code: string; severity: string; detail: string }>;
  receiverDecision: 'NOT_MADE_BY_VITALCV';
  meaning: string;
}

export interface Receipt {
  content: { schemaVersion: string; kind: string; issuedAt: string; subject: unknown; records: EvidenceRecord[]; gate: GateResult; law: string[] };
  contentHash: string;
  previousReceiptHash: string | null;
  chainHash: string;
  signature: { algorithm: string; keyId: string; signedBytes: string; value: string } | null;
  unsignedNote?: string;
}

export interface DcaManualCapture {
  outcome: 'FOUND' | 'NOT_FOUND';
  licenseNumber?: string; licenseeName?: string; licenseType?: string; statusVerbatim?: string;
  issueDate?: string | null; expirationDate?: string;
  publicDisclosures?: string[] | null; currentAsOfOnSite?: string;
  searchedLicenseNumber?: string; searchTerms?: string;
  capturedAt: string; capturedBy: string; sourceUrl: string; artifactSha256: string;
}

export interface Signer { keyId: string; algorithm: string; sign(bytes: Buffer): string }
export interface Policy { requiredSources: SourceId[]; maxAgeDays: Partial<Record<SourceId, number>>; leieMaxCoverageAgeDays?: number }

export class ProofEngineError extends Error { code: string; retryable: boolean; status: number | null; retryAfterMs: number | null }
export class MemoryCache { constructor(o?: { clock?: () => number }); get(k: string): any; set(k: string, v: any, ttlMs: number): void; clear(): void }
export class RateLimiter { constructor(o?: { minIntervalMs?: number; clock?: () => number; sleep?: (ms: number) => Promise<void> }); acquire(): Promise<void> }
export class NppesClient {
  constructor(o?: { fetchImpl?: typeof fetch; baseUrl?: string; cache?: MemoryCache | null; cacheTtlMs?: number; rateLimiter?: RateLimiter; timeoutMs?: number; maxRetries?: number; sleep?: (ms: number) => Promise<void>; clock?: () => Date; userAgent?: string });
  lookupByNpi(npi: string): Promise<EvidenceRecord>;
}
export class LeieAdapter {
  constructor(o: { loadDataset: () => Promise<{ text: string; coverageThrough: string; fileLabel?: string; downloadedAt?: string; sourceUrl?: string }>; clock?: () => Date });
  screen(k: { npi?: string; firstName: string; lastName: string }): Promise<EvidenceRecord>;
}
export class ProofEngine {
  constructor(o: { nppesClient: NppesClient; leieAdapter: LeieAdapter; policy?: Policy; clock?: () => Date });
  collectCaPa(i: { npi: string; caPaLicense?: string; firstName?: string; lastName?: string; dcaCapture?: DcaManualCapture | null; previousRecords?: EvidenceRecord[]; previousReceiptHash?: string | null; signer?: Signer | null }): Promise<{ records: EvidenceRecord[]; gate: GateResult; receipt: Receipt }>;
}

export const SCHEMA_VERSION: string;
export const GATE_STATUSES: readonly GateStatus[];
export const DEFAULT_POLICY: Policy;
export const NPPES_SOURCE: any; export const LEIE_SOURCE: any; export const CA_DCA_SOURCE: any;
export const NPPES_LIMITATIONS: readonly string[]; export const LEIE_LIMITATIONS: readonly string[]; export const CA_DCA_LIMITATIONS: readonly string[];
export const LEIE_COLUMNS: readonly string[]; export const LEIE_UPDATED_CSV_URL: string; export const RECEIPT_LAW: readonly string[];
export function canonicalJson(v: unknown): string;
export function sha256Hex(i: string | Buffer): string;
export function toIso(d: Date | string): string;
export function validateNpi(npi: string): { valid: boolean; npi: string; reasons: string[] };
export function normalizeName(s: string): string;
export function normalizeCaPaLicense(s: string): string;
export function parsePersonName(raw: string): { firstName: string; lastName: string };
export function baseRecord(o: any): EvidenceRecord;
export function normalizeNppesResult(r: any): Record<string, unknown>;
export function parseCsv(text: string): string[][];
export function parseLeieCsv(text: string): { entries: any[]; rowCount: number; fileSha256: string };
export function matchLeie(entries: any[], k: { npi?: string; firstName?: string; lastName?: string }): { byNpi: any[]; byName: any[] };
export function downloadLeieCsv(o?: any): Promise<{ text: string; sourceUrl: string; lastModified: string | null; etag: string | null }>;
export function manualCaptureRequired(o?: { caPaLicense?: string; collectedAt?: Date }): EvidenceRecord;
export function ingestManualCapture(c: DcaManualCapture): EvidenceRecord;
export function syntheticDcaFixture(c: DcaManualCapture): EvidenceRecord;
export function detectDrift(prev?: EvidenceRecord[], cur?: EvidenceRecord[]): Array<Record<string, unknown>>;
export function evaluateGate(o?: { records?: EvidenceRecord[]; previousRecords?: EvidenceRecord[]; now?: Date; policy?: Policy }): GateResult;
export function ed25519Signer(o: { privateKeyPem: string; keyId: string }): Signer;
export function signerFromEnv(env?: Record<string, string | undefined>, o?: { keyVar?: string; idVar?: string }): Signer | null;
export function createReceipt(o: { subject: unknown; records: EvidenceRecord[]; gate: GateResult; previousReceiptHash?: string | null; issuedAt?: Date; signer?: Signer | null }): Receipt;
export function verifyReceipt(r: Receipt, o?: { publicKeyPem?: string | null }): { intact: boolean; signatureValid: boolean | null; problems: string[]; note: string };
