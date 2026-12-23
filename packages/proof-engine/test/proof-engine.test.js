// All fixtures are invented. NPI 1999999992 is check-digit-valid by construction and
// used here as a synthetic; no real clinician, license, or exclusion row appears anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  NppesClient, LeieAdapter, ProofEngine, RateLimiter, validateNpi, canonicalJson,
  parseCsv, parseLeieCsv, ingestManualCapture, syntheticDcaFixture, evaluateGate,
  detectDrift, createReceipt, verifyReceipt, ed25519Signer, signerFromEnv, LEIE_COLUMNS, sha256Hex,
} from '../src/index.js';

const NPI = '1999999992';
const NOW = new Date('2026-12-16T18:00:00Z');
const noWait = new RateLimiter({ minIntervalMs: 0 });

const nppesBody = (over = {}) => ({
  result_count: 1,
  results: [{
    number: NPI, enumeration_type: 'NPI-1',
    basic: { first_name: 'SARA', last_name: 'SPECIMEN', credential: 'PA-C', status: 'A', enumeration_date: '2020-01-02', last_updated: '2026-11-01', gender: 'F', ...over.basic },
    addresses: [{ address_purpose: 'LOCATION', address_1: '1 INVENTED ST', city: 'SAN JOSE', state: 'CA', postal_code: '951000000', country_code: 'US', telephone_number: '555-0100' }],
    taxonomies: over.taxonomies ?? [{ code: '363A00000X', desc: 'Physician Assistant', primary: true, state: 'CA', license: 'PA99999' }],
    other_names: [], identifiers: [], endpoints: [],
  }],
});
const jsonRes = (body, status = 200, headers = {}) => ({ ok: status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body, text: async () => JSON.stringify(body) });
const nppesClient = (fetchImpl) => new NppesClient({ fetchImpl, rateLimiter: noWait, clock: () => NOW, sleep: async () => {} });

const leieCsv = (rows) => [LEIE_COLUMNS.join(','), ...rows.map((r) => LEIE_COLUMNS.map((c) => r[c] ?? '').join(','))].join('\n');
const CLEAN_LEIE = leieCsv([{ LASTNAME: 'INVENTED', FIRSTNAME: 'OTTO', GENERAL: 'OTHER', NPI: '0000000000', DOB: '19700101', ADDRESS: '9 NOWHERE RD', CITY: 'FRESNO', STATE: 'CA', ZIP: '93700', EXCLTYPE: '1128a1', EXCLDATE: '20240115', REINDATE: '00000000' }]);
const leie = (text = CLEAN_LEIE, coverageThrough = '2026-11-30') => new LeieAdapter({ loadDataset: async () => ({ text, coverageThrough, fileLabel: '11-2026 (synthetic test file)' }), clock: () => NOW });

const capture = (over = {}) => ({
  outcome: 'FOUND', licenseNumber: '99999', licenseeName: 'SPECIMEN, SARA', licenseType: 'Physician Assistant',
  statusVerbatim: 'Current', issueDate: '2020-02-01', expirationDate: '2028-01-31', publicDisclosures: [],
  currentAsOfOnSite: '2026-12-15', capturedAt: '2026-12-15T20:00:00Z', capturedBy: 'VitalCV operator (test)',
  sourceUrl: 'https://search.dca.ca.gov/', artifactSha256: sha256Hex('synthetic artifact'), ...over,
});
const engine = (fetchImpl, leieAdapter = leie()) => new ProofEngine({ nppesClient: nppesClient(fetchImpl), leieAdapter, clock: () => NOW });

test('NPI check digit', () => {
  assert.equal(validateNpi(NPI).valid, true);
  assert.equal(validateNpi('1999999993').valid, false);
  assert.equal(validateNpi('123').valid, false);
  assert.equal(validateNpi('3999999999').valid, false);
});

test('canonical JSON is key-order independent', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  assert.throws(() => canonicalJson({ x: NaN }), /Non-finite/);
});

test('NPPES: found, minimized, sourced, cached with original collectedAt', async () => {
  let calls = 0;
  const c = nppesClient(async (url) => { calls++; assert.match(url, /version=2\.1&number=1999999992/); return jsonRes(nppesBody()); });
  const r = await c.lookupByNpi(NPI);
  assert.equal(r.outcome, 'FOUND');
  assert.equal(r.fields.nppesStatusVerbatim, 'A');
  assert.equal(r.fields.primaryPractice.city, 'SAN JOSE');
  assert.equal(JSON.stringify(r).includes('555-0100'), false, 'phone must be dropped');
  assert.equal(JSON.stringify(r).includes('INVENTED ST'), false, 'street must be dropped');
  assert.match(r.cadence, /daily/);
  const again = await c.lookupByNpi(NPI);
  assert.equal(calls, 1); assert.equal(again.provenance.cacheHit, true); assert.equal(again.collectedAt, r.collectedAt);
});

test('NPPES: not-found is a record; 429 is a hard stop, never retried; 5xx retries then succeeds', async () => {
  assert.equal((await nppesClient(async () => jsonRes({ result_count: 0, results: [] })).lookupByNpi(NPI)).outcome, 'NOT_FOUND');
  let calls = 0;
  await assert.rejects(nppesClient(async () => { calls++; return jsonRes({}, 429, { 'retry-after': '60' }); }).lookupByNpi(NPI), /429/);
  assert.equal(calls, 1);
  let n = 0;
  const r = await nppesClient(async () => (++n < 3 ? jsonRes({}, 503) : jsonRes(nppesBody()))).lookupByNpi(NPI);
  assert.equal(r.outcome, 'FOUND'); assert.equal(n, 3);
  await assert.rejects(nppesClient(async () => jsonRes({ Errors: [{ description: 'bad field' }] })).lookupByNpi(NPI), /bad field/);
});

test('LEIE: CSV quoting, schema drift refusal, DOB/address dropped, zero-NPI handled', () => {
  assert.deepEqual(parseCsv('a,"b,c","d""e"\r\n1,2,3'), [['a', 'b,c', 'd"e'], ['1', '2', '3']]);
  const { entries } = parseLeieCsv(CLEAN_LEIE);
  assert.equal(entries[0].npi, null); assert.equal(entries[0].exclusionDate, '2024-01-15'); assert.equal(entries[0].reinstatementDate, null);
  assert.equal('dob' in entries[0], false); assert.equal(JSON.stringify(entries).includes('NOWHERE'), false);
  assert.throws(() => parseLeieCsv('LASTNAME,FIRSTNAME\nX,Y'), /schema drift/);
});

test('LEIE: no coverage window, no evidence; name keys required', async () => {
  await assert.rejects(new LeieAdapter({ loadDataset: async () => ({ text: CLEAN_LEIE }) }).screen({ npi: NPI, firstName: 'SARA', lastName: 'SPECIMEN' }), /coverageThrough is required/);
  await assert.rejects(leie().screen({ npi: NPI }), /requires first\+last/);
});

test('DCA: manual capture validated; fake hosts and anonymous captures rejected', () => {
  assert.equal(ingestManualCapture(capture()).fields.licenseNumberNormalized, '99999');
  assert.throws(() => ingestManualCapture(capture({ sourceUrl: 'https://dca-lookalike.example.com/' })), /ca\.gov/);
  assert.throws(() => ingestManualCapture(capture({ capturedBy: '' })), /capturedBy/);
  assert.throws(() => ingestManualCapture(capture({ artifactSha256: 'nope' })), /artifactSha256/);
  assert.throws(() => ingestManualCapture(capture({ publicDisclosures: 'none' })), /publicDisclosures/);
});

test('end to end: complete packet, receipt intact, no forbidden verdict language', async () => {
  const { gate, receipt, records } = await engine(async () => jsonRes(nppesBody())).collectCaPa({ npi: NPI, caPaLicense: '99999', dcaCapture: capture() });
  assert.equal(gate.status, 'EVIDENCE_COMPLETE', JSON.stringify(gate, null, 2));
  assert.equal(gate.receiverDecision, 'NOT_MADE_BY_VITALCV');
  assert.equal(records.find((r) => r.sourceId === 'OIG_LEIE').coverage.through, '2026-11-30');
  assert.equal(verifyReceipt(receipt).intact, true);
  assert.match(receipt.unsignedNote, /not attributable/);
  const text = JSON.stringify(receipt);
  for (const banned of ['pre-credentialed', 'privileging-ready', '"VERIFIED"', 'verified once']) assert.equal(text.toLowerCase().includes(banned.toLowerCase()), false, banned);
});

test('missing DCA capture = INCOMPLETE with a human work item, not a fake lane', async () => {
  const { gate, records } = await engine(async () => jsonRes(nppesBody())).collectCaPa({ npi: NPI, caPaLicense: '99999' });
  assert.equal(gate.status, 'INCOMPLETE');
  const d = records.find((r) => r.sourceId === 'CA_DCA_PA');
  assert.equal(d.outcome, 'MANUAL_CAPTURE_REQUIRED'); assert.match(d.nextActionOwner, /human/);
});

test('synthetic fixture refused; stale LEIE coverage refused; unresolved name hit incomplete', async () => {
  const base = await engine(async () => jsonRes(nppesBody())).collectCaPa({ npi: NPI, dcaCapture: capture() });
  const swapped = base.records.map((r) => (r.sourceId === 'CA_DCA_PA' ? syntheticDcaFixture(capture()) : r));
  assert.equal(evaluateGate({ records: swapped, now: NOW }).incompleteReasons[0].code, 'SYNTHETIC_NOT_EVIDENCE');

  const stale = await engine(async () => jsonRes(nppesBody()), leie(CLEAN_LEIE, '2026-06-30')).collectCaPa({ npi: NPI, dcaCapture: capture() });
  assert.ok(stale.gate.incompleteReasons.some((r) => r.code === 'LEIE_COVERAGE_STALE'));

  const nameHit = leieCsv([{ LASTNAME: 'SPECIMEN', FIRSTNAME: 'SARA', NPI: '0000000000', EXCLTYPE: '1128b4', EXCLDATE: '20250101', STATE: 'NV' }]);
  const hit = await engine(async () => jsonRes(nppesBody()), leie(nameHit)).collectCaPa({ npi: NPI, dcaCapture: capture() });
  assert.equal(hit.gate.status, 'INCOMPLETE');
  assert.ok(hit.gate.reviewFlags.some((f) => f.code === 'OIG_LEIE_POSSIBLE_NAME_MATCH'));
});

test('exact-NPI LEIE match: evidence can be complete, negative in full, never a clearance', async () => {
  const csv = leieCsv([{ LASTNAME: 'SPECIMEN', FIRSTNAME: 'SARA', NPI, EXCLTYPE: '1128a1', EXCLDATE: '20251001', STATE: 'CA' }]);
  const { gate, records } = await engine(async () => jsonRes(nppesBody()), leie(csv)).collectCaPa({ npi: NPI, dcaCapture: capture() });
  assert.equal(gate.status, 'EVIDENCE_COMPLETE');
  assert.ok(gate.reviewFlags.some((f) => f.code === 'OIG_LEIE_MATCH_BY_NPI'));
  assert.equal(records.find((r) => r.sourceId === 'OIG_LEIE').fields.matchesByNpi[0].exclusionType, '1128a1');
});

test('drift and cross-source conflict both land in DRIFT_DETECTED', async () => {
  const first = await engine(async () => jsonRes(nppesBody())).collectCaPa({ npi: NPI, dcaCapture: capture() });
  const second = await engine(async () => jsonRes(nppesBody())).collectCaPa({
    npi: NPI, dcaCapture: capture({ statusVerbatim: 'Delinquent', publicDisclosures: ['Synthetic disclosure text'] }),
    previousRecords: first.records, previousReceiptHash: first.receipt.chainHash,
  });
  assert.equal(second.gate.status, 'DRIFT_DETECTED');
  assert.ok(second.gate.drift.some((d) => d.field === 'statusVerbatim'));
  assert.ok(second.gate.reviewFlags.some((f) => f.code === 'CA_PUBLIC_DISCLOSURES_PRESENT'));
  assert.equal(second.receipt.previousReceiptHash, first.receipt.chainHash);

  const conflict = await engine(async () => jsonRes(nppesBody({ taxonomies: [{ code: '363A00000X', desc: 'Physician Assistant', primary: true, state: 'CA', license: 'PA11111' }] })))
    .collectCaPa({ npi: NPI, dcaCapture: capture() });
  assert.equal(conflict.gate.status, 'DRIFT_DETECTED');
  assert.ok(conflict.gate.drift.some((d) => d.kind === 'CROSS_SOURCE_CONFLICT'));
  assert.equal(detectDrift([], first.records).length, 0, 'first sighting is not drift');
});

test('source failure is UNAVAILABLE evidence of failure, gate incomplete', async () => {
  const { gate, records } = await engine(async () => { throw new Error('socket gone'); }).collectCaPa({ npi: NPI, firstName: 'SARA', lastName: 'SPECIMEN', dcaCapture: capture() });
  assert.equal(records.find((r) => r.sourceId === 'NPPES').outcome, 'UNAVAILABLE');
  assert.equal(gate.status, 'INCOMPLETE');
});

test('Ed25519 signature: verifies, tampering breaks it, env signer optional', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const signer = ed25519Signer({ privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }), keyId: 'test-key-1' });
  const { receipt } = await engine(async () => jsonRes(nppesBody())).collectCaPa({ npi: NPI, dcaCapture: capture(), signer });
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  assert.deepEqual([verifyReceipt(receipt, { publicKeyPem: pub }).intact, verifyReceipt(receipt, { publicKeyPem: pub }).signatureValid], [true, true]);
  const tampered = structuredClone(receipt);
  tampered.content.gate.status = 'EVIDENCE_COMPLETE'; tampered.content.records[0].outcome = 'FOUND';
  tampered.content.subject.npi = '1000000004';
  assert.equal(verifyReceipt(tampered, { publicKeyPem: pub }).intact, false);
  assert.equal(signerFromEnv({}), null);
  assert.equal(createReceipt({ subject: {}, records: [], gate: { status: 'INCOMPLETE' } }).signature, null);
});
