import { ProofEngineError, baseRecord, normalizeName, sha256Hex, validateNpi } from './core.js';

export const LEIE_SOURCE = Object.freeze({
  sourceId: 'OIG_LEIE',
  sourceName: 'HHS OIG List of Excluded Individuals and Entities (LEIE), downloadable database',
  sourceOwner: 'U.S. Department of Health and Human Services, Office of Inspector General',
  cadence: 'Monthly, updated by the 10th; each file carries actions taken during the prior month, so the coverage window lags the download date',
});
export const LEIE_UPDATED_CSV_URL = 'https://oig.hhs.gov/exclusions/downloadables/UPDATED.csv';
export const LEIE_COLUMNS = Object.freeze(['LASTNAME', 'FIRSTNAME', 'MIDNAME', 'BUSNAME', 'GENERAL', 'SPECIALTY', 'UPIN', 'NPI', 'DOB', 'ADDRESS', 'CITY', 'STATE', 'ZIP', 'EXCLTYPE', 'EXCLDATE', 'REINDATE', 'WAIVERDATE', 'WVRSTATE']);

export const LEIE_LIMITATIONS = Object.freeze([
  'NO_MATCH_IN_FILE means only: no row in this exact file (hash + coverage window on the record) matched these exact keys. It is not a clearance and not a verification result.',
  'Most LEIE rows carry no NPI (zero-filled), so NPI-only screening cannot match most of the file; name keys are required and name hits are unresolved possible matches.',
  'The downloadable file omits SSN/EIN (Privacy Act). Resolving a possible match is human/receiver work against OIG\'s own channels, not something this package decides.',
  'OIG itself says downloadable-database users must confirm specific individuals through its Online Searchable Database (SSN/EIN, which the CSV omits). VitalCV does not collect SSNs, so that confirmation is always an open receiver/clinician step and is flagged on every packet.',
  'OIG exclusion is one list. SAM.gov, state Medicaid exclusion lists, and NPDB are separate gates owned elsewhere; absence here says nothing about them.',
]);

/** Small RFC-4180 CSV parser: quotes, embedded commas/newlines, CRLF. */
export function parseCsv(text) {
  const rows = []; let row = [], field = '', inQuotes = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (inQuotes) throw new ProofEngineError('CSV_UNTERMINATED_QUOTE', 'CSV ends inside a quoted field');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const zeroish = (v) => !v || /^0+$/.test(String(v).trim());
function yyyymmdd(v) {
  if (zeroish(v)) return null;
  const s = String(v).trim();
  if (!/^\d{8}$/.test(s)) return null;
  const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/**
 * Parse the LEIE CSV. DOB and street ADDRESS are dropped at parse time on purpose:
 * this lane matches on NPI + name and keeps no sensitive identifiers it does not need.
 */
export function parseLeieCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) throw new ProofEngineError('LEIE_EMPTY', 'LEIE CSV is empty');
  const header = rows[0].map((h) => h.trim().toUpperCase());
  const missing = LEIE_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) throw new ProofEngineError('LEIE_SCHEMA', `LEIE CSV missing columns: ${missing.join(', ')} (schema drift — stop, do not guess)`);
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const entries = rows.slice(1).map((r) => {
    const g = (c) => (r[idx[c]] ?? '').trim();
    return {
      lastName: g('LASTNAME') || null, firstName: g('FIRSTNAME') || null, middleName: g('MIDNAME') || null,
      businessName: g('BUSNAME') || null, general: g('GENERAL') || null, specialty: g('SPECIALTY') || null,
      npi: zeroish(g('NPI')) ? null : g('NPI'),
      city: g('CITY') || null, state: g('STATE') || null, zip: zeroish(g('ZIP')) ? null : g('ZIP'),
      exclusionType: g('EXCLTYPE') || null, exclusionDate: yyyymmdd(g('EXCLDATE')),
      reinstatementDate: yyyymmdd(g('REINDATE')), waiverDate: yyyymmdd(g('WAIVERDATE')), waiverState: g('WVRSTATE') || null,
    };
  });
  return { entries, rowCount: entries.length, fileSha256: sha256Hex(String(text)) };
}

export function matchLeie(entries, { npi, firstName, lastName }) {
  const byNpi = npi ? entries.filter((e) => e.npi === String(npi)) : [];
  const f = normalizeName(firstName), l = normalizeName(lastName);
  const byName = f && l
    ? entries.filter((e) => !byNpi.includes(e) && normalizeName(e.firstName) === f && normalizeName(e.lastName) === l)
    : [];
  return { byNpi, byName };
}

/** Download helper (injectable fetch). Callers schedule this monthly; tests never call it. */
export async function downloadLeieCsv({ fetchImpl = globalThis.fetch, url = LEIE_UPDATED_CSV_URL, timeoutMs = 60_000 } = {}) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (res.status === 429) throw new ProofEngineError('LEIE_RATE_LIMITED', 'OIG returned 429; stop, do not loop', { status: 429 });
  if (!res.ok) throw new ProofEngineError('LEIE_HTTP', `OIG LEIE download HTTP ${res.status}`, { status: res.status, retryable: res.status >= 500 });
  return { text: await res.text(), sourceUrl: url, lastModified: res.headers?.get?.('last-modified') ?? null, etag: res.headers?.get?.('etag') ?? null };
}

export class LeieAdapter {
  /**
   * loadDataset: async () => ({ text, coverageThrough, fileLabel?, downloadedAt?, sourceUrl? })
   * coverageThrough (ISO date, e.g. '2026-10-31') is REQUIRED and supplied by the operator
   * from OIG's downloads page label — the CSV itself does not state its window, and this
   * package will not infer one. No window, no evidence.
   */
  constructor({ loadDataset, clock = () => new Date() } = {}) {
    if (typeof loadDataset !== 'function') throw new ProofEngineError('LEIE_NO_LOADER', 'Inject loadDataset() returning {text, coverageThrough, ...}');
    this.loadDataset = loadDataset; this.clock = clock; this.cached = null;
  }
  async #dataset() {
    if (this.cached) return this.cached;
    const d = await this.loadDataset();
    if (!d?.text) throw new ProofEngineError('LEIE_NO_TEXT', 'loadDataset() must return CSV text');
    if (!d.coverageThrough || Number.isNaN(Date.parse(d.coverageThrough))) {
      throw new ProofEngineError('LEIE_NO_COVERAGE', 'coverageThrough is required (prior-month window from OIG\'s file label); refusing to print a LEIE record without its window');
    }
    this.cached = { ...parseLeieCsv(d.text), coverageThrough: d.coverageThrough, fileLabel: d.fileLabel ?? null, downloadedAt: d.downloadedAt ?? null, sourceUrl: d.sourceUrl ?? LEIE_UPDATED_CSV_URL };
    return this.cached;
  }
  async screen({ npi, firstName, lastName }) {
    if (npi && !validateNpi(npi).valid) throw new ProofEngineError('INVALID_NPI', validateNpi(npi).reasons.join('; '));
    if (!normalizeName(firstName) || !normalizeName(lastName)) {
      throw new ProofEngineError('LEIE_NAME_REQUIRED', 'LEIE screening requires first+last name: most rows have no NPI, so NPI-only screening would be theatre');
    }
    const ds = await this.#dataset();
    const { byNpi, byName } = matchLeie(ds.entries, { npi, firstName, lastName });
    const outcome = byNpi.length ? 'MATCH_BY_NPI' : byName.length ? 'POSSIBLE_NAME_MATCH' : 'NO_MATCH_IN_FILE';
    return baseRecord({
      ...LEIE_SOURCE, collectedAt: this.clock(), outcome,
      coverage: { through: ds.coverageThrough, fileLabel: ds.fileLabel, note: 'File carries actions taken during the prior month; window supplied from OIG file label, never inferred from CSV bytes.' },
      nextActionOwner: outcome === 'NO_MATCH_IN_FILE' ? 'VitalCV (re-collect monthly)' : 'Human reviewer / receiver (resolve against OIG channels)',
      fields: {
        screenedKeys: { npi: npi ?? null, firstName: normalizeName(firstName), lastName: normalizeName(lastName), matchingRule: 'exact NPI, else exact normalized first+last name; no fuzzy matching' },
        datasetRowCount: ds.rowCount,
        matchesByNpi: byNpi, possibleNameMatches: byName, // negatives kept in full, same dignity as positives
      },
      provenance: { mode: 'DOWNLOADED_DATASET', sourceUrl: ds.sourceUrl, fileSha256: ds.fileSha256, downloadedAt: ds.downloadedAt },
      limitations: [...LEIE_LIMITATIONS],
    });
  }
}
