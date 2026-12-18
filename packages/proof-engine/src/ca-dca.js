import { ProofEngineError, baseRecord, normalizeCaPaLicense } from './core.js';

export const CA_DCA_SOURCE = Object.freeze({
  sourceId: 'CA_DCA_PA',
  sourceName: 'California Department of Consumer Affairs (DCA) License Search — Physician Assistant Board record',
  sourceOwner: 'Physician Assistant Board of California (data) / Department of Consumer Affairs (website)',
  // PAB certification of primary-source data: the DCA site reflects the Board's primary
  // source information, "updated by DCA each evening, except Sunday", current as of the
  // date indicated on the site. (pab.ca.gov primary-source certification, read 2026-12-16.)
  cadence: 'Updated by DCA each evening, except Sunday; current as of the date indicated on the site (PAB primary-source certification)',
});

export const CA_DCA_LIMITATIONS = Object.freeze([
  'NO API LANE EXISTS HERE. This package does not scrape DCA/BreEZe, does not call any undocumented endpoint, and does not claim an iServices/publicLicDelta route (unverified in our own research, 2026-12-04). A human reads the public DCA License Search and captures it with a receipt until a sanctioned API route is granted in writing.',
  'The Board certifies the DCA site as reflecting its primary-source data. VitalCV collecting that page is still collection/provenance — the receiver\'s own primary-source verification duty (NCQA certifies the verifier, not the record) is unchanged.',
  'License status is kept verbatim as DCA printed it. VitalCV does not translate it into an eligibility verdict.',
  'Manual capture can contain human transcription error; the artifact hash binds the record to the captured page/PDF so a receiver can re-read the exact artifact.',
]);

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

function checkCommon(c) {
  const problems = [];
  if (!c?.capturedAt || Number.isNaN(Date.parse(c.capturedAt))) problems.push('capturedAt (ISO timestamp) required');
  if (!c?.capturedBy) problems.push('capturedBy (named human/role) required — an anonymous capture is not evidence');
  if (!/^[0-9a-f]{64}$/i.test(c?.artifactSha256 ?? '')) problems.push('artifactSha256 (SHA-256 of the saved page/PDF/screenshot) required');
  let host = null;
  try { host = new URL(c?.sourceUrl).hostname; } catch { /* handled below */ }
  if (!host || !(host === 'ca.gov' || host.endsWith('.ca.gov'))) problems.push('sourceUrl must be an official *.ca.gov DCA/Board page');
  if (problems.length) throw new ProofEngineError('DCA_CAPTURE_INVALID', `Manual capture rejected: ${problems.join('; ')}`);
}

/** The honest empty state: a work item for a human, not a fake integration. */
export function manualCaptureRequired({ caPaLicense, collectedAt = new Date() } = {}) {
  return baseRecord({
    ...CA_DCA_SOURCE, collectedAt, outcome: 'MANUAL_CAPTURE_REQUIRED',
    nextActionOwner: 'VitalCV human operator (read DCA License Search, save artifact, ingest capture)',
    fields: { caPaLicense: caPaLicense ?? null, instructions: 'Open the official DCA License Search, select Physician Assistant Board, search the license number, save the result page/PDF, hash it (SHA-256), then ingestManualCapture(). Do not automate this step.' },
    provenance: { mode: 'MANUAL_CAPTURE', automated: false },
    limitations: [...CA_DCA_LIMITATIONS],
  });
}

/**
 * Ingest one human capture. Found:
 * { outcome:'FOUND', licenseNumber, licenseeName, licenseType, statusVerbatim,
 *   issueDate?, expirationDate, publicDisclosures: string[]|null, currentAsOfOnSite?,
 *   capturedAt, capturedBy, sourceUrl, artifactSha256 }
 * Not found: { outcome:'NOT_FOUND', searchedLicenseNumber, searchTerms, ...common }
 * publicDisclosures: [] means "page showed none", null means "not captured" — different facts.
 */
export function ingestManualCapture(c) {
  checkCommon(c);
  const common = {
    ...CA_DCA_SOURCE, collectedAt: c.capturedAt,
    coverage: c.currentAsOfOnSite ? { currentAsOfOnSite: c.currentAsOfOnSite } : null,
    collectionOwner: c.capturedBy,
    provenance: { mode: 'MANUAL_CAPTURE', automated: false, sourceUrl: c.sourceUrl, artifactSha256: c.artifactSha256.toLowerCase(), capturedBy: c.capturedBy },
    limitations: [...CA_DCA_LIMITATIONS],
  };
  if (c.outcome === 'NOT_FOUND') {
    if (!c.searchedLicenseNumber && !c.searchTerms) throw new ProofEngineError('DCA_CAPTURE_INVALID', 'NOT_FOUND capture must state what was searched');
    return baseRecord({ ...common, outcome: 'NOT_FOUND', nextActionOwner: 'Clinician (confirm license number) / VitalCV', fields: { searchedLicenseNumber: c.searchedLicenseNumber ?? null, searchTerms: c.searchTerms ?? null } });
  }
  if (c.outcome !== 'FOUND') throw new ProofEngineError('DCA_CAPTURE_INVALID', "capture.outcome must be 'FOUND' or 'NOT_FOUND'");
  const problems = [];
  if (!normalizeCaPaLicense(c.licenseNumber)) problems.push('licenseNumber required');
  if (!c.licenseeName) problems.push('licenseeName (verbatim) required');
  if (!c.statusVerbatim) problems.push('statusVerbatim required — copy DCA\'s word, do not interpret it');
  if (!isDate(c.expirationDate)) problems.push('expirationDate (YYYY-MM-DD) required');
  if (c.issueDate != null && !isDate(c.issueDate)) problems.push('issueDate must be YYYY-MM-DD');
  if (c.publicDisclosures !== null && !Array.isArray(c.publicDisclosures)) problems.push('publicDisclosures must be an array ([] = page showed none) or null (not captured)');
  if (problems.length) throw new ProofEngineError('DCA_CAPTURE_INVALID', `Manual capture rejected: ${problems.join('; ')}`);
  return baseRecord({
    ...common, outcome: 'FOUND', nextActionOwner: 'VitalCV (re-capture before expiry / on cadence)',
    fields: {
      licenseNumber: String(c.licenseNumber), licenseNumberNormalized: normalizeCaPaLicense(c.licenseNumber),
      licenseeNameVerbatim: c.licenseeName, licenseType: c.licenseType ?? 'Physician Assistant',
      statusVerbatim: c.statusVerbatim, issueDate: c.issueDate ?? null, expirationDate: c.expirationDate,
      publicDisclosures: c.publicDisclosures,
    },
  });
}

/** Test/demo helper ONLY. Marked synthetic; the gate refuses it as evidence. */
export function syntheticDcaFixture(capture) {
  const r = ingestManualCapture(capture);
  return { ...r, provenance: { ...r.provenance, mode: 'SYNTHETIC_FIXTURE', synthetic: true } };
}
