import { describe, expect, it, vi } from 'vitest';
import { NppesClient } from '@vitalcv/proof-engine';
import { NppesPreviewProvider } from '@/lib/vitalcv/provider.server';

/**
 * Provider unit tests with a MOCKED fetch — no live NPPES calls.
 * The synthetic NPPES payload below is invented test data shaped like
 * the public API's response; the NPI is the canonical check-digit
 * example already used in repo fixtures, not a clinician's record.
 */

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response;
}

const FULL_RESULT = {
  number: 1234567893,
  enumeration_type: 'NPI-1',
  basic: {
    first_name: 'Synthetic',
    last_name: 'Clinician',
    credential: 'PA-C',
    status: 'A',
    enumeration_date: '2007-05-23',
    last_updated: '2024-01-15',
  },
  addresses: [
    {
      address_purpose: 'LOCATION',
      city: 'Exampleton',
      state: 'CA',
      postal_code: '902100000',
    },
  ],
  taxonomies: [
    { code: '363A00000X', desc: 'Physician Assistant', primary: true, state: 'CA', license: 'SYNTH1' },
  ],
};

function providerWithFetch(fetchImpl: typeof fetch) {
  const client = new NppesClient({
    fetchImpl,
    sleep: async () => {},
    cache: null,
  });
  return new NppesPreviewProvider({
    client,
    fetchImpl,
    now: () => new Date('2026-12-17T12:00:00.000Z'),
  });
}

describe('NppesPreviewProvider.getByNpi (mocked fetch)', () => {
  it('maps a FOUND record with source attribution and lawful statuses only', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ result_count: 1, results: [FULL_RESULT] }),
    ) as unknown as typeof fetch;
    const provider = providerWithFetch(fetchImpl);

    const result = await provider.getByNpi('1234567893');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    const { record } = result;
    expect(record.displayName).toBe('Synthetic Clinician');
    expect(record.credential).toBe('PA-C');
    expect(record.specialty).toBe('Physician Assistant');
    expect(record.publicLocation).toBe('Exampleton, CA');
    expect(record.assembledAt).toBe('2026-12-17T12:00:00.000Z');
    expect(record.sources[0].state).toBe('returned');
    expect(record.sources[0].sourceName).toMatch(/NPPES/);
    for (const fact of record.facts) {
      expect(['EVIDENCE_COMPLETE', 'INCOMPLETE', 'DRIFT_DETECTED']).toContain(fact.status);
      expect(fact.source.name).toMatch(/NPPES/);
      expect(fact.doesNotEstablish).toMatch(/does not ensure or validate/i);
      expect(fact.doesNotEstablish).toMatch(/licensed or credentialed/i);
    }
    const specialty = record.facts.find((f) => f.id === 'nppes-specialty');
    expect(specialty?.value).toBe('Physician Assistant');
    expect(specialty?.status).toBe('EVIDENCE_COMPLETE');
    expect(specialty?.checkedAt).toBeTruthy();
  });

  it('missing fields become INCOMPLETE facts with a gap reason', async () => {
    const sparse = {
      number: 1234567893,
      enumeration_type: 'NPI-1',
      basic: { first_name: 'Synthetic', last_name: 'Clinician' },
      addresses: [],
      taxonomies: [],
    };
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ result_count: 1, results: [sparse] }),
    ) as unknown as typeof fetch;
    const provider = providerWithFetch(fetchImpl);

    const result = await provider.getByNpi('1234567893');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    const credential = result.record.facts.find((f) => f.id === 'nppes-credential');
    expect(credential?.value).toBeNull();
    expect(credential?.status).toBe('INCOMPLETE');
    expect(credential?.gapReason).toMatch(/did not list/);
    const specialty = result.record.facts.find((f) => f.id === 'nppes-specialty');
    expect(specialty?.status).toBe('INCOMPLETE');
    expect(result.record.credential).toBeUndefined();
    expect(result.record.specialty).toBeUndefined();
  });

  it('empty results map to not_found with the attempt recorded', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ result_count: 0, results: [] }),
    ) as unknown as typeof fetch;
    const provider = providerWithFetch(fetchImpl);

    const result = await provider.getByNpi('1234567893');
    expect(result.kind).toBe('not_found');
    if (result.kind !== 'not_found') return;
    expect(result.npi).toBe('1234567893');
    expect(result.sources[0].state).toBe('returned');
  });

  it('a thrown fetch maps to unavailable, never invented data', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    const provider = providerWithFetch(fetchImpl);

    const result = await provider.getByNpi('1234567893');
    expect(result.kind).toBe('unavailable');
    if (result.kind !== 'unavailable') return;
    expect(result.reason).toMatch(/cannot show a record honestly/);
    expect(result.sources[0].state).toBe('unavailable');
  });

  it('a 429 maps to unavailable and is never retry-looped', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({}, 429),
    ) as unknown as typeof fetch;
    const provider = providerWithFetch(fetchImpl);

    const result = await provider.getByNpi('1234567893');
    expect(result.kind).toBe('unavailable');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('NppesPreviewProvider.searchByNameState (mocked fetch)', () => {
  it('maps results to candidates and never auto-selects', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ result_count: 1, results: [FULL_RESULT] }),
    ) as unknown as typeof fetch;
    const provider = providerWithFetch(fetchImpl);

    const result = await provider.searchByNameState({
      name: 'Synthetic Clinician',
      state: 'CA',
    });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].displayName).toBe('Synthetic Clinician');
    expect(result.candidates[0].npi).toBe('1234567893');
    expect(result.candidates[0].publicLocation).toBe('Exampleton, CA');
    const calledUrl = String((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    // parsePersonName (Proof Engine) uppercases name parts for NPPES.
    expect(calledUrl).toContain('first_name=SYNTHETIC');
    expect(calledUrl).toContain('last_name=CLINICIAN');
    expect(calledUrl).toContain('state=CA');
  });

  it('search failure maps to unavailable', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({}, 503),
    ) as unknown as typeof fetch;
    const provider = providerWithFetch(fetchImpl);

    const result = await provider.searchByNameState({
      name: 'Synthetic Clinician',
      state: 'CA',
    });
    expect(result.kind).toBe('unavailable');
  });
});
