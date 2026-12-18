import { MemoryCache, ProofEngineError, RateLimiter, baseRecord, canonicalJson, sha256Hex, validateNpi } from './core.js';

export const NPPES_SOURCE = Object.freeze({
  sourceId: 'NPPES',
  sourceName: 'CMS NPPES NPI Registry, Read API v2.1',
  sourceOwner: 'Centers for Medicare & Medicaid Services (CMS)',
  // Official API help (read 2026-12-16): "The API retrieves data from NPPES daily."
  // This supersedes the older internal "weekly CMS registry" line for the API lane;
  // the downloadable dissemination files have their own monthly/weekly cadence.
  cadence: 'API retrieves from NPPES daily (CMS API help); provider data is self-reported and changes only when the provider updates it',
  baseUrl: 'https://npiregistry.cms.hhs.gov/api/',
});

export const NPPES_LIMITATIONS = Object.freeze([
  'An NPI does not ensure or validate that the provider is licensed or credentialed (CMS, verbatim in substance).',
  'NPPES fields (name, taxonomy, license number/state, addresses) are provider self-reported at enumeration/update.',
  'Collection/provenance only: this record is evidence for a receiver to act on, never a verification result.',
]);

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined && o?.[k] !== '').map((k) => [k, o[k]]));

export function normalizeNppesResult(r) {
  const b = r.basic ?? {};
  const addresses = Array.isArray(r.addresses) ? r.addresses : [];
  const location = addresses.find((a) => a.address_purpose === 'LOCATION') ?? addresses[0] ?? {};
  return {
    npi: String(r.number),
    enumerationType: r.enumeration_type ?? null,
    // Verbatim CMS status ('A' active / 'D' deactivated) — never translated into a VitalCV verdict.
    nppesStatusVerbatim: b.status ?? null,
    firstName: b.first_name ?? null, middleName: b.middle_name ?? null, lastName: b.last_name ?? null,
    credentialVerbatim: b.credential ?? null,
    enumerationDate: b.enumeration_date ?? null,
    lastUpdatedInNppes: b.last_updated ?? null,
    deactivationDate: b.deactivation_date ?? null,
    reactivationDate: b.reactivation_date ?? null,
    taxonomies: (r.taxonomies ?? []).map((t) => pick(t, ['code', 'desc', 'primary', 'state', 'license', 'taxonomy_group'])),
    // Data minimization: practice city/state/ZIP only. No phone, fax, street, gender.
    primaryPractice: pick(location, ['city', 'state', 'postal_code', 'country_code']),
    otherNames: (r.other_names ?? []).map((n) => pick(n, ['first_name', 'middle_name', 'last_name', 'credential'])),
  };
}

export class NppesClient {
  constructor({
    fetchImpl = globalThis.fetch, baseUrl = NPPES_SOURCE.baseUrl,
    cache = new MemoryCache(), cacheTtlMs = 24 * 60 * 60 * 1000,
    rateLimiter = new RateLimiter(), timeoutMs = 10_000, maxRetries = 2,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)), clock = () => new Date(),
    userAgent = 'VitalCV-ProofEngine/0.1 (public NPPES collection; contact via vitalcv)',
  } = {}) {
    if (typeof fetchImpl !== 'function') throw new ProofEngineError('NO_FETCH', 'Inject fetchImpl (Node >=20 has global fetch)');
    Object.assign(this, { fetchImpl, baseUrl, cache, cacheTtlMs, rateLimiter, timeoutMs, maxRetries, sleep, clock, userAgent });
  }

  async #request(url) {
    let lastErr;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.rateLimiter.acquire();
      let res;
      try {
        res = await this.fetchImpl(url, { headers: { accept: 'application/json', 'user-agent': this.userAgent }, signal: AbortSignal.timeout(this.timeoutMs) });
      } catch (e) {
        lastErr = new ProofEngineError('NPPES_NETWORK', `NPPES request failed: ${e.message}`, { retryable: true, cause: e });
        if (attempt < this.maxRetries) { await this.sleep(250 * 2 ** attempt); continue; }
        throw lastErr;
      }
      if (res.status === 429) {
        // Hard stop, never auto-retried: a free public API saying "slow down" gets obeyed, not looped on.
        const ra = Number(res.headers?.get?.('retry-after'));
        throw new ProofEngineError('NPPES_RATE_LIMITED', 'NPPES returned 429; stop and retry later, do not loop', { status: 429, retryAfterMs: Number.isFinite(ra) ? ra * 1000 : null });
      }
      if (res.status >= 500) {
        lastErr = new ProofEngineError('NPPES_HTTP', `NPPES HTTP ${res.status}`, { status: res.status, retryable: true });
        if (attempt < this.maxRetries) { await this.sleep(250 * 2 ** attempt); continue; }
        throw lastErr;
      }
      if (!res.ok) throw new ProofEngineError('NPPES_HTTP', `NPPES HTTP ${res.status}`, { status: res.status });
      let body;
      try { body = await res.json(); } catch (e) { throw new ProofEngineError('NPPES_BAD_JSON', 'NPPES returned non-JSON', { cause: e }); }
      if (Array.isArray(body?.Errors) && body.Errors.length) {
        throw new ProofEngineError('NPPES_API_ERROR', `NPPES API error: ${body.Errors.map((e) => e.description ?? JSON.stringify(e)).join('; ')}`);
      }
      return body;
    }
    throw lastErr;
  }

  /** One individual by NPI. NOT_FOUND is a first-class record, not an exception. */
  async lookupByNpi(npi) {
    const v = validateNpi(npi);
    if (!v.valid) throw new ProofEngineError('INVALID_NPI', v.reasons.join('; '));
    const cached = this.cache?.get(`nppes:${v.npi}`);
    if (cached) return { ...cached, provenance: { ...cached.provenance, cacheHit: true } }; // collectedAt stays the original collection time
    const url = `${this.baseUrl}?version=2.1&number=${encodeURIComponent(v.npi)}`;
    const body = await this.#request(url);
    const results = Array.isArray(body?.results) ? body.results : [];
    const collectedAt = this.clock();
    const common = {
      ...NPPES_SOURCE, collectedAt, limitations: [...NPPES_LIMITATIONS],
      provenance: { mode: 'LIVE_API', url, apiVersion: '2.1', responseSha256: sha256Hex(canonicalJson(body)), cacheHit: false },
    };
    delete common.baseUrl;
    const record = results.length === 0
      ? baseRecord({ ...common, outcome: 'NOT_FOUND', fields: { npi: v.npi, resultCount: 0 }, nextActionOwner: 'Clinician (confirm NPI) / VitalCV' })
      : baseRecord({ ...common, outcome: 'FOUND', fields: { ...normalizeNppesResult(results[0]), resultCount: results.length } });
    if (results.length > 1) record.limitations.push(`NPPES returned ${results.length} results for one NPI; first kept, receiver should look.`);
    this.cache?.set(`nppes:${v.npi}`, record, this.cacheTtlMs);
    return record;
  }
}
