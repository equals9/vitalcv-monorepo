import { createHash } from 'node:crypto';

export const SCHEMA_VERSION = 'vitalcv.proof-engine/1';

export class ProofEngineError extends Error {
  constructor(code, message, { retryable = false, status = null, retryAfterMs = null, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'ProofEngineError';
    this.code = code; this.retryable = retryable; this.status = status; this.retryAfterMs = retryAfterMs;
  }
}

/** Deterministic JSON: sorted keys, no undefined/NaN/bigint surprises. */
export function canonicalJson(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ProofEngineError('NON_CANONICAL', 'Non-finite number cannot be receipted');
    return JSON.stringify(value);
  }
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  throw new ProofEngineError('NON_CANONICAL', `Value of type ${typeof value} cannot be receipted`);
}

export const sha256Hex = (input) => createHash('sha256').update(input).digest('hex');
export const toIso = (d) => (d instanceof Date ? d : new Date(d)).toISOString();

/** NPI: 10 digits, Luhn over the 80840 prefix + NPI (CMS check-digit rule). Shape only — says nothing about licensure. */
export function validateNpi(npi) {
  const s = String(npi ?? '').trim();
  if (!/^\d{10}$/.test(s)) return { valid: false, npi: s, reasons: ['NPI must be exactly 10 digits'] };
  if (!/^[12]/.test(s)) return { valid: false, npi: s, reasons: ['NPI must begin with 1 (individual) or 2 (organization)'] };
  const digits = `80840${s}`; let total = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    total += n;
  }
  return total % 10 === 0
    ? { valid: true, npi: s, reasons: [] }
    : { valid: false, npi: s, reasons: ['NPI check digit (Luhn, 80840 prefix) does not match'] };
}

export function normalizeName(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** "PA 012345", "PA12345" and "12345" are the same CA PA license for comparison purposes. */
export function normalizeCaPaLicense(s) {
  return String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^PA/, '').replace(/^0+(?=\d)/, '');
}

/** Parse "LAST, FIRST MIDDLE" or "FIRST MIDDLE LAST" into comparable tokens. */
export function parsePersonName(raw) {
  const s = String(raw ?? '');
  if (s.includes(',')) {
    const [last, rest = ''] = s.split(',', 2);
    return { lastName: normalizeName(last), firstName: normalizeName(rest).split(' ')[0] ?? '' };
  }
  const parts = normalizeName(s).split(' ').filter(Boolean);
  return { firstName: parts[0] ?? '', lastName: parts.length > 1 ? parts[parts.length - 1] : '' };
}

export class MemoryCache {
  constructor({ clock = () => Date.now() } = {}) { this.clock = clock; this.map = new Map(); }
  get(key) {
    const e = this.map.get(key);
    if (!e) return null;
    if (e.expiresAt <= this.clock()) { this.map.delete(key); return null; }
    return e.value;
  }
  set(key, value, ttlMs) { this.map.set(key, { value, expiresAt: this.clock() + ttlMs }); }
  clear() { this.map.clear(); }
}

/** Serializing minimum-interval limiter: polite to free public APIs by construction. */
export class RateLimiter {
  constructor({ minIntervalMs = 350, clock = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    this.minIntervalMs = minIntervalMs; this.clock = clock; this.sleep = sleep;
    this.last = 0; this.chain = Promise.resolve();
  }
  acquire() {
    const run = async () => {
      const wait = this.last + this.minIntervalMs - this.clock();
      if (wait > 0) await this.sleep(wait);
      this.last = this.clock();
    };
    this.chain = this.chain.then(run, run);
    return this.chain;
  }
}

export function baseRecord({ sourceId, sourceName, sourceOwner, cadence, collectedAt, outcome, collectionOwner = 'VitalCV', nextActionOwner = 'VitalCV', coverage = null, fields = {}, provenance = {}, limitations = [] }) {
  return {
    schemaVersion: SCHEMA_VERSION, sourceId, sourceName, sourceOwner, cadence,
    collectedAt: toIso(collectedAt), coverage, outcome,
    collectionOwner, nextActionOwner, fields, provenance, limitations,
  };
}
