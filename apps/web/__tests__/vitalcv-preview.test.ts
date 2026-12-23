import { describe, expect, it } from 'vitest';
import {
  STATUS_PLAIN,
  buildClaimHref,
  factAttribution,
  formatCheckedDate,
  isStale,
  parsePreviewSearchParams,
  safeHttpsUrl,
  sortFacts,
  summarizeFacts,
  validateNameState,
  validateNpi,
} from '@/lib/vitalcv/preview';
import type { PublicPreviewRecord } from '@/lib/vitalcv/preview';
import { VITALCV_COPY } from '@/lib/vitalcv/copy';

/**
 * Ported from the lane-2 design-cover suite
 * (live-parallel-2026-12-16/lane2-design-cover/tests/preview.test.mjs,
 * node:test) to the repo's Vitest conventions. The fixture is synthetic
 * test data only and lives in this test file, never in a production path.
 */
const fixtureRecord: PublicPreviewRecord = {
  npi: '1234567893',
  displayName: 'Fixture Clinician',
  credential: 'PA-C',
  specialty: 'Family medicine',
  publicLocation: 'Example, CA',
  assembledAt: '2026-12-16T12:00:00.000Z',
  facts: [
    {
      id: 'practice', category: 'practice', label: 'Practice listing',
      value: 'Example Clinic', status: 'DRIFT_DETECTED',
      source: { name: 'Registry A', url: 'https://example.org/a' },
      checkedAt: '2026-12-16T12:00:00.000Z',
      conflicts: [{
        value: 'Other Clinic',
        source: { name: 'Registry B' },
        checkedAt: '2026-12-15T12:00:00.000Z',
      }],
    },
    {
      id: 'licence', category: 'licence', label: 'Licence',
      value: 'Active, CA', status: 'EVIDENCE_COMPLETE',
      source: { name: 'State board' },
      checkedAt: '2026-12-16T12:00:00.000Z',
      doesNotEstablish: 'Does not establish privileging or payer enrollment.',
    },
    {
      id: 'dea', category: 'certification', label: 'DEA',
      value: null, status: 'INCOMPLETE',
      source: { name: 'DEA' }, checkedAt: null,
      gapReason: 'Not checked yet.',
    },
  ],
  sources: [
    { sourceName: 'State board', state: 'returned', checkedAt: '2026-12-16T12:00:00.000Z' },
    { sourceName: 'DEA', state: 'not_checked', checkedAt: null },
  ],
};

describe('preview contract (ported lane suite)', () => {
  it('NPI: valid check digit, separators stripped', () => {
    expect(validateNpi('1234567893')).toEqual({ ok: true, npi: '1234567893' });
    expect(validateNpi(' 1234-567 893 ')).toEqual({ ok: true, npi: '1234567893' });
  });

  it('NPI: errors repair and preserve what was typed', () => {
    const bad = validateNpi('1234567890');
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.message).toMatch(/check digit/);
      expect(bad.entered).toBe('1234567890');
    }
    const short = validateNpi('123');
    expect(short.ok).toBe(false);
    if (!short.ok) expect(short.message).toMatch(/3 digits/);
    const letters = validateNpi('12345abcde');
    expect(letters.ok).toBe(false);
    if (!letters.ok) expect(letters.message).toMatch(/digits only/);
    expect(validateNpi('').ok).toBe(false);
  });

  it('only the three lawful statuses exist, each with plain words', () => {
    expect(Object.keys(STATUS_PLAIN).sort()).toEqual(
      ['DRIFT_DETECTED', 'EVIDENCE_COMPLETE', 'INCOMPLETE'],
    );
    for (const words of Object.values(STATUS_PLAIN)) expect(words.length).toBeGreaterThan(3);
  });

  it('name+state validation', () => {
    expect(validateNameState('  A  Clinician ', 'ca')).toEqual(
      { ok: true, query: { name: 'A Clinician', state: 'CA' } },
    );
    expect(validateNameState('A Clinician', 'ZZ').ok).toBe(false);
    expect(validateNameState(' ', 'CA').ok).toBe(false);
    const withSpecialty = validateNameState('A Clinician', 'CA', ' PA ');
    expect(withSpecialty.ok && withSpecialty.query.specialty).toBe('PA');
  });

  it('route parsing: entry / npi / search / invalid', () => {
    expect(parsePreviewSearchParams({})).toEqual({ kind: 'entry' });
    expect(parsePreviewSearchParams({ npi: '1234567893' })).toEqual(
      { kind: 'npi', npi: '1234567893' },
    );
    expect(parsePreviewSearchParams({ name: 'A Clinician', state: 'CA' }).kind).toBe('search');
    const invalid = parsePreviewSearchParams({ npi: '123' });
    expect(invalid.kind).toBe('invalid');
    if (invalid.kind === 'invalid') expect(invalid.enteredNpi).toBe('123');
    // a name without a state is an error, never a silent nationwide search
    expect(parsePreviewSearchParams({ name: 'A Clinician' }).kind).toBe('invalid');
  });

  it('facts: strongest first, honest counts, attribution always present', () => {
    expect(sortFacts(fixtureRecord.facts).map((f) => f.id)).toEqual(
      ['licence', 'dea', 'practice'],
    );
    expect(summarizeFacts(fixtureRecord.facts)).toEqual(
      { EVIDENCE_COMPLETE: 1, INCOMPLETE: 1, DRIFT_DETECTED: 1 },
    );
    expect(summarizeFacts([])).toEqual(
      { EVIDENCE_COMPLETE: 0, INCOMPLETE: 0, DRIFT_DETECTED: 0 },
    );
    expect(factAttribution(fixtureRecord.facts[1])).toBe(
      'State board · checked Dec 16, 2026',
    );
    expect(factAttribution(fixtureRecord.facts[2])).toBe('DEA · not checked yet');
  });

  it('dates and staleness never invent certainty', () => {
    expect(formatCheckedDate('2026-12-16T23:30:00.000Z')).toBe('Dec 16, 2026');
    expect(formatCheckedDate(null)).toBe('date not provided');
    expect(formatCheckedDate('nonsense')).toBe('date not provided');
    const now = new Date('2026-12-16T13:00:00.000Z');
    expect(isStale('2026-12-16T12:00:00.000Z', now)).toBe(false);
    expect(isStale('2026-12-14T12:00:00.000Z', now)).toBe(true);
    expect(isStale('nonsense', now)).toBeNull();
  });

  it('only https source links render; claim href carries the public NPI', () => {
    expect(safeHttpsUrl('https://example.org/a')).toBeTruthy();
    expect(safeHttpsUrl('http://example.org')).toBeNull();
    expect(safeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpsUrl(undefined)).toBeNull();
    expect(buildClaimHref('/claim', '1234567893')).toBe('/claim?npi=1234567893');
    expect(buildClaimHref('/claim?from=preview', '1234567893')).toBe(
      '/claim?from=preview&npi=1234567893',
    );
  });

  it('copy module loads and keeps critical words complete', () => {
    expect(VITALCV_COPY.money).toMatch(/Employers pay only when a clinician starts/);
    expect(VITALCV_COPY.boundary).toMatch(/credentialing, and privileging decisions stay/);
    expect(VITALCV_COPY.outcomes).toHaveLength(3);
    expect(VITALCV_COPY.steps).toHaveLength(3);
  });
});
